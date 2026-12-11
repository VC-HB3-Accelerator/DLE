/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Задачи ведущего по расписанию. Время — московское (UTC+3, без перехода на летнее).
 * Раз в минуту созревшие задачи запускаются обычным ходом ведущего в отдельном чате задачи.
 * Без человека выполняются только заранее разрешённые бесплатные обратимые записи, остальное ждёт «да».
 */

const crypto = require('crypto');

const MSK_MS = 3 * 3600 * 1000;
const KINDS = ['once', 'daily', 'weekly', 'monthly'];
const MAX_PER_OWNER = 20;
const MAX_PROMPT = 2000;
const MAX_TITLE = 120;
const MAX_NOTE = 300;
const MISSED_MAX_MS = 12 * 3600 * 1000;
const TICK_MS = 60 * 1000;
const FIRST_TICK_MS = 20 * 1000;
const DUE_BATCH = 10;
const HISTORY = 8;
const REST = new Set(['done', 'partial', 'failed', 'cancelled', 'waiting_human']);
const BUSY = new Set(['running', 'waiting_human']);
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

/** Бесплатные записи, которые возвращает «Отменить действия хода», — их можно разрешить заранее. */
const ALLOWED_TOOLS = Object.freeze([
  'tables.create',
  'tables.add_columns',
  'tables.add_rows',
  'tables.update_cells',
  'page.update',
  'blog.create_draft',
  'listing.create_draft',
  'memory.save',
]);

const TOOL_LABELS = {
  'tables.create': 'создать таблицу',
  'tables.add_columns': 'добавить колонки',
  'tables.add_rows': 'добавить строки',
  'tables.update_cells': 'исправить ячейки',
  'page.update': 'исправить неопубликованную статью или объявление',
  'blog.create_draft': 'черновик статьи',
  'listing.create_draft': 'черновик объявления',
  'memory.save': 'заметка в памяти',
};

const COLS = `id, owner_user_id, title, prompt, kind, time_of_day, to_char(run_date, 'YYYY-MM-DD') AS run_date,
  weekdays, month_day, allow_tools, lead_model, session_id, enabled, next_run_at, last_run_at,
  last_job_id, last_status, last_note, unread, created_at`;

let timer = null;
let ticking = false;

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = true;
  return error;
}

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function sessions(hooks) {
  return hooks.sessions || require('./mediaAgentSessionService');
}

function nowOf(hooks) {
  return new Date((hooks.now || Date.now)());
}

function ownerOf(ownerUserId) {
  const owner = require('./orchOwnerGuard').sessionIdOf(ownerUserId);
  if (!owner) throw fail('OWNER_REQUIRED', 'Нет владельца', 403);
  return owner;
}

function parseTime(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  if (!match) throw fail('SCHEDULE_INVALID', 'Время — в виде ЧЧ:ММ, например 09:00');
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!match) throw fail('SCHEDULE_INVALID', 'Дата — в виде ГГГГ-ММ-ДД');
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (day.getUTCMonth() !== Number(match[2]) - 1) throw fail('SCHEDULE_INVALID', 'Нет такой даты');
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function mskDate(y, m, d, time) {
  const [hh, mm] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m, d, hh, mm) - MSK_MS);
}

/** Ближайший запуск строго после from; null — больше не будет (разовая в прошлом). */
function nextRun(schedule, from = new Date()) {
  const time = schedule.time_of_day;
  if (schedule.kind === 'once') {
    const [y, m, d] = String(schedule.run_date).split('-').map(Number);
    const at = mskDate(y, m - 1, d, time);
    return at > from ? at : null;
  }
  const local = new Date(from.getTime() + MSK_MS);
  for (let i = 0; i <= 62; i += 1) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth();
    const d = day.getUTCDate();
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const fits = schedule.kind === 'daily'
      || (schedule.kind === 'weekly' && schedule.weekdays.includes(day.getUTCDay() || 7))
      || (schedule.kind === 'monthly' && d === Math.min(schedule.month_day, lastDay));
    if (!fits) continue;
    const at = mskDate(y, m, d, time);
    if (at > from) return at;
  }
  return null;
}

/** Ввод из окна или от ведущего → определение задачи. */
function normalize(raw = {}) {
  const prompt = String(raw.prompt || '').trim();
  if (!prompt) throw fail('SCHEDULE_INVALID', 'Нужен текст задачи');
  if (prompt.length > MAX_PROMPT) throw fail('SCHEDULE_INVALID', `Текст задачи — до ${MAX_PROMPT} знаков`);
  const title = (String(raw.title || '').replace(/\s+/g, ' ').trim() || prompt.replace(/\s+/g, ' ')).slice(0, MAX_TITLE);
  const kind = String(raw.kind || '');
  if (!KINDS.includes(kind)) throw fail('SCHEDULE_INVALID', 'Когда: один раз, каждый день, по дням недели или раз в месяц');
  const out = {
    title,
    prompt,
    kind,
    time_of_day: parseTime(raw.time ?? raw.time_of_day),
    run_date: null,
    weekdays: [],
    month_day: null,
    allow_tools: [],
    lead_model: String(raw.lead_model ?? raw.leadModel ?? '').trim().slice(0, 200) || null,
  };
  if (kind === 'once') out.run_date = parseDate(raw.date ?? raw.run_date);
  if (kind === 'weekly') {
    const days = [...new Set((Array.isArray(raw.weekdays) ? raw.weekdays : []).map(Number))]
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
      .sort((a, b) => a - b);
    if (!days.length) throw fail('SCHEDULE_INVALID', 'Выберите дни недели');
    out.weekdays = days;
  }
  if (kind === 'monthly') {
    const day = Number(raw.month_day);
    if (!Number.isInteger(day) || day < 1 || day > 31) throw fail('SCHEDULE_INVALID', 'Число месяца — от 1 до 31');
    out.month_day = day;
  }
  const tools = [...new Set((Array.isArray(raw.allow_tools) ? raw.allow_tools : []).map(String))];
  const denied = tools.filter((id) => !ALLOWED_TOOLS.includes(id));
  if (denied.length) {
    throw fail('SCHEDULE_INVALID', `Заранее разрешить можно только бесплатные обратимые записи, нельзя: ${denied.join(', ')}`);
  }
  out.allow_tools = tools;
  return out;
}

function formatDate(value) {
  const [y, m, d] = String(value || '').split('-');
  return y && m && d ? `${d}.${m}.${y}` : String(value || '');
}

function describe(schedule) {
  const at = `в ${schedule.time_of_day} мск`;
  if (schedule.kind === 'once') return `один раз ${formatDate(schedule.run_date)} ${at}`;
  if (schedule.kind === 'daily') return `каждый день ${at}`;
  if (schedule.kind === 'weekly') return `по ${schedule.weekdays.map((d) => WEEKDAYS[d - 1]).join(', ')} ${at}`;
  const tail = schedule.month_day > 28 ? ' (в коротком месяце — в последний день)' : '';
  return `каждый месяц ${schedule.month_day}-го ${at}${tail}`;
}

function toolsText(tools = []) {
  return tools.map((id) => TOOL_LABELS[id] || id).join(', ');
}

function approvalText(args = {}) {
  try {
    const schedule = normalize(args);
    const allowed = schedule.allow_tools.length
      ? ` Без «да» в запуске: ${toolsText(schedule.allow_tools)}; остальное — с вашим «да».`
      : ' Все записи в запуске — с вашим «да».';
    return `Создать задачу по расписанию «${schedule.title}» — ${describe(schedule)}?${allowed}`;
  } catch (e) {
    return `Создать задачу по расписанию? ${e.message}`;
  }
}

function fromRow(row) {
  return {
    ...row,
    weekdays: (row.weekdays || []).map(Number),
    month_day: row.month_day == null ? null : Number(row.month_day),
    allow_tools: row.allow_tools || [],
  };
}

function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

function publicRow(row) {
  const schedule = fromRow(row);
  return {
    id: schedule.id,
    title: schedule.title,
    prompt: schedule.prompt,
    kind: schedule.kind,
    time: schedule.time_of_day,
    date: schedule.run_date || null,
    weekdays: schedule.weekdays,
    month_day: schedule.month_day,
    allow_tools: schedule.allow_tools,
    lead_model: schedule.lead_model || '',
    session_id: schedule.session_id || null,
    enabled: Boolean(schedule.enabled),
    next_run_at: iso(schedule.next_run_at),
    last_run_at: iso(schedule.last_run_at),
    last_job_id: schedule.last_job_id || null,
    last_status: schedule.last_status || null,
    last_note: schedule.last_note || null,
    unread: Number(schedule.unread) || 0,
    when: describe(schedule),
  };
}

async function ownedRow(ownerUserId, id, hooks) {
  const owner = ownerOf(ownerUserId);
  const { rows } = await query(hooks)(
    `SELECT ${COLS} FROM ai_agent_schedules WHERE id = $1 AND owner_user_id = $2`,
    [Number(id) || 0, owner]
  );
  if (!rows[0]) throw fail('NOT_FOUND', 'Задача по расписанию не найдена', 404);
  return fromRow(rows[0]);
}

async function list({ ownerUserId } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const { rows } = await query(hooks)(
    `SELECT ${COLS} FROM ai_agent_schedules WHERE owner_user_id = $1 ORDER BY created_at DESC`,
    [owner]
  );
  return rows.map(publicRow);
}

async function create({ ownerUserId, ...input } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const schedule = normalize(input);
  const next = nextRun(schedule, nowOf(hooks));
  if (!next) throw fail('SCHEDULE_PAST', 'Это время уже прошло — выберите будущее');
  const { rows: [count] } = await query(hooks)('SELECT count(*)::int AS n FROM ai_agent_schedules WHERE owner_user_id = $1', [owner]);
  if (Number(count?.n) >= MAX_PER_OWNER) throw fail('SCHEDULE_LIMIT', `Не больше ${MAX_PER_OWNER} задач по расписанию`, 409);
  const sessionId = await sessions(hooks).createTaskSession({ ownerUserId: owner, title: `По расписанию: ${schedule.title}` });
  const { rows } = await query(hooks)(
    `INSERT INTO ai_agent_schedules
       (owner_user_id, title, prompt, kind, time_of_day, run_date, weekdays, month_day, allow_tools, lead_model, session_id, next_run_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING ${COLS}`,
    [owner, schedule.title, schedule.prompt, schedule.kind, schedule.time_of_day, schedule.run_date,
      schedule.weekdays, schedule.month_day, schedule.allow_tools, schedule.lead_model, sessionId, next]
  );
  return publicRow(rows[0]);
}

/** Правка: определение целиком (как при создании) и/или вкл/выкл. Следующий запуск пересчитывается. */
async function update({ ownerUserId, id, enabled, ...input } = {}, hooks = {}) {
  const current = await ownedRow(ownerUserId, id, hooks);
  const touched = ['title', 'prompt', 'kind', 'time', 'date', 'weekdays', 'month_day', 'allow_tools', 'lead_model']
    .some((key) => input[key] !== undefined);
  const schedule = touched
    ? normalize({
      title: current.title,
      prompt: current.prompt,
      kind: current.kind,
      time: current.time_of_day,
      date: current.run_date,
      weekdays: current.weekdays,
      month_day: current.month_day,
      allow_tools: current.allow_tools,
      lead_model: current.lead_model,
      ...input,
    })
    : current;
  const on = enabled === undefined ? Boolean(current.enabled) : Boolean(enabled);
  const next = on ? nextRun(schedule, nowOf(hooks)) : null;
  if (on && !next) throw fail('SCHEDULE_PAST', 'Это время уже прошло — выберите будущее');
  const { rows } = await query(hooks)(
    `UPDATE ai_agent_schedules
     SET title = $3, prompt = $4, kind = $5, time_of_day = $6, run_date = $7, weekdays = $8, month_day = $9,
         allow_tools = $10, lead_model = $11, enabled = $12, next_run_at = $13, updated_at = NOW()
     WHERE id = $1 AND owner_user_id = $2
     RETURNING ${COLS}`,
    [current.id, current.owner_user_id, schedule.title, schedule.prompt, schedule.kind, schedule.time_of_day,
      schedule.run_date, schedule.weekdays, schedule.month_day, schedule.allow_tools, schedule.lead_model, on, next]
  );
  return publicRow(rows[0]);
}

/** Удаляется задача; её чат остаётся в истории. */
async function remove({ ownerUserId, id } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const { rows } = await query(hooks)(
    'DELETE FROM ai_agent_schedules WHERE id = $1 AND owner_user_id = $2 RETURNING id',
    [Number(id) || 0, owner]
  );
  if (!rows[0]) throw fail('NOT_FOUND', 'Задача по расписанию не найдена', 404);
  return { deleted: true, id: rows[0].id };
}

async function seen({ ownerUserId, id } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  await query(hooks)('UPDATE ai_agent_schedules SET unread = 0 WHERE id = $1 AND owner_user_id = $2', [Number(id) || 0, owner]);
  return { ok: true };
}

async function mark(id, { status, note = null }, hooks) {
  await query(hooks)(
    'UPDATE ai_agent_schedules SET last_status = $2, last_note = $3, unread = unread + 1, updated_at = NOW() WHERE id = $1',
    [id, status, note ? String(note).slice(0, MAX_NOTE) : null]
  );
}

function notify(ownerUserId, event, hooks) {
  if (hooks.notify) {
    hooks.notify(ownerUserId, event);
    return;
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    require('../wsHub').sendLeadEvent(ownerUserId, event);
  } catch { /* без сокета окно увидит итог при открытии */ }
}

function scheduleNote(schedule) {
  const allowed = schedule.allow_tools.length
    ? `Без подтверждения выполнятся: ${toolsText(schedule.allow_tools)}. `
    : '';
  return [
    `Это запуск по расписанию «${schedule.title}» (${describe(schedule)}).`,
    'Пользователя рядом нет: не задавай вопросов, выбирай разумно сам и коротко напиши в ответе, что решил.',
    `${allowed}Остальные записи вызывай как обычно — они подождут «да» пользователя.`,
  ].join(' ');
}

/** Итог хода → текст в чат задачи (для истории и поиска), отметка в задаче, сигнал окну. */
async function finish(schedule, sessionId, view, hooks) {
  const owner = schedule.owner_user_id;
  const status = view.job.status;
  const text = view.reply || '';
  const messages = await sessions(hooks).patchServerMessage({ ownerUserId: owner, id: sessionId, leadJobId: view.job.id, patch: { text } });
  const note = status === 'waiting_human' ? 'Ждёт вашего «да»' : (view.error || text);
  await query(hooks)(
    `UPDATE ai_agent_schedules SET last_status = $2, last_note = $3, unread = unread + 1, updated_at = NOW()
     WHERE id = $1 AND last_job_id = $4`,
    [schedule.id, status, note ? String(note).slice(0, MAX_NOTE) : null, view.job.id]
  );
  notify(owner, { event: 'schedule', schedule_id: schedule.id, session_id: sessionId, messages: messages || undefined }, hooks);
}

/** Ход задачи продолжился в окне (после «да») — итог тоже попадает в расписание. */
async function afterLeadState(job, event, hooks = {}) {
  const id = job?.lead?.schedule_id;
  if (!id || event?.event !== 'state' || !REST.has(event.view?.job?.status)) return;
  const { rows } = await query(hooks)(
    'SELECT id, owner_user_id, session_id FROM ai_agent_schedules WHERE id = $1 AND last_job_id = $2',
    [id, job.id]
  );
  if (rows[0]?.session_id) await finish(rows[0], rows[0].session_id, event.view, hooks);
}

async function ensureChat(schedule, hooks) {
  const api = sessions(hooks);
  const chat = schedule.session_id
    ? await api.getOwnedSession({ ownerUserId: schedule.owner_user_id, id: schedule.session_id })
    : null;
  if (chat) return chat;
  const id = await api.createTaskSession({ ownerUserId: schedule.owner_user_id, title: `По расписанию: ${schedule.title}` });
  await query(hooks)('UPDATE ai_agent_schedules SET session_id = $2 WHERE id = $1', [schedule.id, id]);
  return { id, messages: [] };
}

/** Один запуск: обычный ход ведущего в фоне, в чат задачи — запрос и ответ (ответ дописывается по готовности). */
async function runSchedule(schedule, hooks = {}) {
  let registered = () => {};
  const ready = new Promise((resolve) => { registered = resolve; });
  try {
    const store = hooks.jobStore || require('./orchJobStore');
    const last = schedule.last_job_id ? await store.getJob(schedule.last_job_id).catch(() => null) : null;
    if (last && BUSY.has(last.status)) {
      const note = last.status === 'waiting_human' ? 'Пропущено: прошлый запуск ждёт вашего «да»' : 'Пропущено: прошлый запуск ещё идёт';
      await mark(schedule.id, { status: 'skipped', note }, hooks);
      return { status: 'skipped', note };
    }
    const owner = schedule.owner_user_id;
    const can = (hooks.canFor || require('./orchPermissions').canForUser)(owner);
    if (!(await can('USE_ORCHESTRATOR'))) {
      const note = 'Пропущено: у владельца нет доступа к агенту';
      await mark(schedule.id, { status: 'skipped', note }, hooks);
      return { status: 'skipped', note };
    }
    const chat = await ensureChat(schedule, hooks);
    const history = sessions(hooks).chatMessages(chat).slice(-HISTORY).map((m) => ({ role: m.role, content: m.text }));
    const emit = (job, event) => {
      notify(owner, event, hooks);
      if (event.event === 'state' && REST.has(event.view?.job?.status)) {
        void ready.then(() => finish(schedule, chat.id, event.view, hooks)).catch(() => {});
      }
    };
    const view = await (hooks.lead || require('./orchLeadLoop')).startTurn({
      message: schedule.prompt,
      history,
      ownerUserId: owner,
      sessionId: chat.id,
      model: schedule.lead_model || '',
      can,
      autoApprove: schedule.allow_tools,
      extraNote: scheduleNote(schedule),
      scheduleId: schedule.id,
    }, { ...(hooks.leadHooks || {}), background: true, emit, scheduleEmit: true });
    const jobId = view.job.id;
    const messages = await sessions(hooks).appendServerMessages({
      ownerUserId: owner,
      id: chat.id,
      messages: [
        { id: crypto.randomUUID(), role: 'user', text: schedule.prompt, origin: 'schedule', scheduleId: schedule.id },
        { id: crypto.randomUUID(), role: 'assistant', text: '', status: 'generating', leadJobId: jobId, origin: 'schedule', scheduleId: schedule.id },
      ],
    });
    await query(hooks)(
      `UPDATE ai_agent_schedules SET last_run_at = NOW(), last_job_id = $2, last_status = 'running', last_note = NULL, updated_at = NOW()
       WHERE id = $1`,
      [schedule.id, jobId]
    );
    notify(owner, { event: 'schedule', schedule_id: schedule.id, session_id: chat.id, messages }, hooks);
    return { status: 'running', job_id: jobId, session_id: chat.id };
  } catch (e) {
    const note = `Не запустилась: ${e.message || 'ошибка'}`;
    await mark(schedule.id, { status: 'failed', note }, hooks).catch(() => {});
    return { status: 'failed', note };
  } finally {
    registered();
  }
}

/** «Запустить сейчас» из окна: не сдвигает расписание. */
async function runNow({ ownerUserId, id } = {}, hooks = {}) {
  const schedule = await ownedRow(ownerUserId, id, hooks);
  const result = await runSchedule(schedule, hooks);
  return { result, schedule: publicRow(await ownedRow(ownerUserId, id, hooks)) };
}

/** Созревшие задачи: сдвинуть на следующий раз (кто сдвинул — тот и запускает), пропущенное больше 12 часов назад — отметить. */
async function tick(hooks = {}) {
  const now = nowOf(hooks);
  const { rows } = await query(hooks)(
    `SELECT ${COLS} FROM ai_agent_schedules WHERE enabled AND next_run_at <= $1 ORDER BY next_run_at LIMIT ${DUE_BATCH}`,
    [now]
  );
  const results = [];
  for (const row of rows) {
    const schedule = fromRow(row);
    const next = nextRun(schedule, now);
    const claimed = await query(hooks)(
      `UPDATE ai_agent_schedules SET next_run_at = $2, enabled = $3, updated_at = NOW()
       WHERE id = $1 AND enabled AND next_run_at = $4 RETURNING id`,
      [schedule.id, next, Boolean(next), row.next_run_at]
    );
    if (!claimed.rows[0]) continue;
    if (now - new Date(row.next_run_at) > MISSED_MAX_MS) {
      const note = 'Пропущено: сервер был выключен в момент запуска';
      await mark(schedule.id, { status: 'skipped', note }, hooks);
      notify(schedule.owner_user_id, { event: 'schedule', schedule_id: schedule.id, session_id: schedule.session_id }, hooks);
      results.push({ id: schedule.id, status: 'skipped', note });
      continue;
    }
    results.push({ id: schedule.id, ...(await runSchedule(schedule, hooks)) });
  }
  return results;
}

async function safeTick() {
  if (ticking) return;
  ticking = true;
  try {
    await tick();
  } catch (e) {
    try {
      require('../utils/logger').warn(`[schedules] ${e.message}`);
    } catch { /* без логгера */ }
  } finally {
    ticking = false;
  }
}

function startScheduler() {
  if (timer || process.env.NODE_TEST_CONTEXT) return;
  setTimeout(safeTick, FIRST_TICK_MS).unref();
  timer = setInterval(safeTick, TICK_MS);
  timer.unref();
}

module.exports = {
  afterLeadState,
  ALLOWED_TOOLS,
  nextRun,
  normalize,
  describe,
  approvalText,
  list,
  create,
  update,
  remove,
  seen,
  runNow,
  runSchedule,
  tick,
  startScheduler,
};
