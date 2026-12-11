/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Главный агент: модель сама выбирает инструменты ОС. Чтение — сразу,
 * запись — пауза до «да» пользователя. Состояние и шаги — в orchestrator_jobs.
 *
 * Харнес: ход идёт в фоне, после каждого шага задача сохраняется (контрольная точка)
 * и событие уходит владельцу по WebSocket. Задачу пишет только этот цикл.
 * После перезапуска сервера задачи «в работе» продолжаются с последней точки.
 */

const crypto = require('crypto');
const ownerGuard = require('./orchOwnerGuard');
const leadTools = require('./orchLeadTools');
const leadContext = require('./orchLeadContext');
const leadPrompt = require('./orchLeadPrompt');
const cabinetBridge = require('./orchCabinetBridge');
const { DELEGATE_TOOL } = require('./orchSubAgents');
const repeatGuard = require('./orchRepeatGuard');

const MAX_PARALLEL_READS = 5;
const RESULT_CHARS = 12000;
const MODEL_ROLE = 'brief_chat';
const JOB_KIND = 'lead_run';
const PLAN_TOOL = 'plan.update';
const ASK_TOOL = 'user.ask';
const MAX_ASK_OPTIONS = 6;
const MAX_STEER_CHARS = 4000;
/** Всегда с отдельным «да»: «разрешить до конца задачи» на них не действует. */
const NEVER_AUTO_APPROVE = new Set(['card.publish']);
const UNDO_MAX = 100;
const UNDO_STATUSES = new Set(['done', 'partial', 'failed', 'cancelled']);
const MODEL_LOG_MAX = 100;
const PLAN_STATUSES = new Set(['pending', 'in_progress', 'done', 'cancelled']);
const MAX_PLAN_ITEMS = 20;
const CONTINUE_TEXT = 'Продолжай с того места, где остановился.';
const RESUME_MAX_AGE_MS = 60 * 60 * 1000;


const BUDGET_PROMPT = 'Лимит задачи исчерпан. Инструменты больше не вызывай. '
  + 'Коротко ответь пользователю: что уже сделано, что осталось и что нужно от него. '
  + 'Он может нажать «Продолжить».';

/** Задачи, которые сейчас идут в этом процессе: id → AbortController. */
const ACTIVE = new Map();
/** Сообщения пользователя во время хода: id → тексты, забираются перед запросом к модели. */
const STEER = new Map();

function fail(code, message, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function stopped() {
  return fail('JOB_STOPPED', 'Задача остановлена', 409);
}

function jobStore(hooks) {
  return hooks.jobStore || require('./orchJobStore');
}

function jobRefs(hooks) {
  if (hooks.jobRefs) return hooks.jobRefs;
  return process.env.NODE_TEST_CONTEXT ? null : require('./orchJobRefs');
}

function defaultEmit(job, event) {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    require('../wsHub').sendLeadEvent(job.owner_user_id, event);
  } catch { /* без сокета окно догрузит состояние запросом */ }
}

/** Выбранная модель упала — честная ошибка, без перехода на «Авто». */
function modelFailed(choice, e) {
  return fail('MODEL_FAILED', `Модель «${choice}» не ответила: ${e.message || 'ошибка'}. Выберите другую модель или «Авто».`, 502);
}

async function chat(messages, definitions, ctx, opts = {}) {
  const { hooks } = ctx;
  if (hooks.chat) {
    const msg = await hooks.chat(messages, definitions, { ...opts, signal: ctx.signal });
    if (msg?.usage) ctx.onUsage({ provider: 'test', model: msg.model || 'test', usage: msg.usage });
    return msg;
  }
  const router = hooks.router || require('./orchModelRouter');
  let res;
  try {
    if (ctx.model && !ctx.route) ctx.route = await router.routeForModel(ctx.model);
    res = await router.chatForRole(MODEL_ROLE, messages, {
      tools: definitions,
      toolChoice: opts.toolChoice,
      temperature: 0.2,
      maxTokens: 4000,
      onDelta: opts.onDelta,
      signal: ctx.signal,
      route: ctx.route || undefined,
    });
  } catch (e) {
    if (ctx.model && !ctx.signal?.aborted && e.code !== 'MODEL_UNAVAILABLE') throw modelFailed(ctx.model, e);
    throw e;
  }
  ctx.onUsage({ provider: res.route?.provider, model: res.model || res.route?.model, usage: res.usage });
  return res.message || { content: res.content };
}

/** Расход токенов хода: всего и по моделям (ведущий и помощники). */
function addUsage(job, { provider, model, usage, helper = false } = {}) {
  if (!usage) return;
  const total = job.lead.usage || { calls: 0, input: 0, output: 0, cached: 0, by_model: {} };
  const key = `${provider || '?'}:${model || '?'}`;
  const row = total.by_model[key] || { calls: 0, input: 0, output: 0, cached: 0, helper: false };
  for (const target of [total, row]) {
    target.calls += 1;
    target.input += Number(usage.input) || 0;
    target.output += Number(usage.output) || 0;
    target.cached += Number(usage.cached) || 0;
  }
  row.helper = row.helper || helper;
  total.by_model[key] = row;
  job.lead.usage = total;
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw || '').trim() || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function clip(value) {
  const text = JSON.stringify(value ?? null);
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}…[обрезано]` : text;
}

function summarize(toolId, result) {
  if (result?.error) return String(result.error);
  if (toolId === 'search_web') return `источников: ${(result?.sources || []).length}`;
  if (toolId === 'fetch_url') return result?.title || result?.final_url || 'страница загружена';
  if (toolId === 'tables.list') return `таблиц: ${(result?.tables || []).length}`;
  if (toolId === 'tables.read') return `строк: ${(result?.rows || []).length} из ${result?.total_rows ?? 0}`;
  if (toolId === 'tables.create') return `таблица #${result?.table_id}`;
  if (toolId === 'tables.add_columns') return `колонок: ${(result?.columns || []).length}`;
  if (toolId === 'tables.add_rows') return `строк: ${result?.row_count ?? 0}`;
  if (toolId === 'rag.answer') return result?.answer ? 'ответ найден' : 'ответа нет';
  if (toolId === 'file.parse') return `строк: ${(result?.rows || []).length}, колонок: ${(result?.columns || []).length}`;
  if (toolId === 'crm.contacts.search') return `контактов: ${(result?.contacts || []).length} из ${result?.total ?? 0}`;
  if (toolId === 'crm.contacts.get') return `контакт #${result?.contact?.id}`;
  if (toolId === 'crm.contacts.create') {
    return `${result?.attached ? 'привязан' : 'создан'} контакт #${result?.contact?.id}`;
  }
  if (toolId === 'crm.tags.list') return `тегов: ${(result?.tags || []).length}`;
  if (toolId === 'crm.tags.assign') return `контактов: ${result?.contacts_updated ?? 0}`;
  if (toolId === 'site_parser.start_job') return `задача парсера #${result?.job_id}`;
  if (toolId === 'propose.start') {
    return `propose #${result?.run_id}: ${result?.total ?? '?'} контактов, CRM не писали`;
  }
  if (toolId === 'propose.status') {
    const run = result?.run;
    if (run) return `propose #${run.run_id}: ${run.status}, proposals ${run.proposals_count ?? 0}`;
    return `propose-runs: ${(result?.runs || []).length}`;
  }
  if (toolId === 'site_parser.get_job') {
    return result?.job ? `задача #${result.job.id}: ${result.job.status}` : `задач: ${(result?.jobs || []).length}`;
  }
  if (toolId === 'broadcast.list') return `рассылок: ${(result?.campaigns || []).length}`;
  if (toolId === 'broadcast.create_draft') {
    return `рассылка #${result?.campaign_id} подготовлена, получателей: ${result?.planned_recipients ?? 0}`;
  }
  if (toolId === 'blog.list') return `страниц: ${(result?.pages || []).length}`;
  if (toolId === 'blog.create_draft') return `черновик статьи #${result?.page_id}`;
  if (toolId === 'page.read') return `страница #${result?.page_id}: ${result?.total_chars ?? 0} знаков`;
  if (toolId === 'page.update') return `страница #${result?.page_id} исправлена (${(result?.changed || []).join(', ')})`;
  if (toolId === 'tables.update_cells') return `ячеек исправлено: ${result?.updated ?? 0}`;
  if (toolId === 'tables.delete_rows') return `строк удалено: ${result?.deleted ?? 0}`;
  if (toolId === 'crm.contacts.update') return `контакт #${result?.contact_id} исправлен`;
  if (toolId === 'memory.save') return 'заметка сохранена';
  if (toolId === 'schedule.create') return `задача по расписанию #${result?.schedule_id}: ${result?.when || ''}`;
  if (toolId === 'chats.search') return `чатов: ${(result?.chats || []).length}`;
  if (toolId === 'chats.read') return `чат «${result?.title || ''}»: сообщений ${(result?.messages || []).length} из ${result?.total ?? 0}`;
  if (toolId === 'image.find_reference') return `образцов: ${(result?.references || []).length}`;
  if (toolId === 'media.generate') return `${result?.kind === 'video' ? 'видео' : 'картинка'} в медиатеке #${result?.media_id}`;
  if (toolId === 'listing.batch_start') return `пакет запущен, объектов: ${(result?.targets || []).length}`;
  if (toolId === DELEGATE_TOOL) {
    const done = { ok: 'готово', partial: 'частично', failed: 'не справился' };
    return (result?.results || [])
      .map((row) => `${row.title || row.agent_id}: ${done[row.status] || row.status}`)
      .join('; ') || 'поручений нет';
  }
  return 'готово';
}

function attachmentsNote({ documents = [], images = [] } = {}) {
  const lines = [];
  if (documents.length) {
    lines.push('Приложенные файлы (разбор — file.parse с index):');
    documents.forEach((doc, i) => lines.push(`${i}) ${doc.filename || 'file'} (${doc.mime || 'unknown'})`));
  }
  if (images.length) lines.push(`Приложено изображений: ${images.length}.`);
  return lines.join('\n');
}

function addStep(job, step) {
  const now = new Date().toISOString();
  job.steps = [...(job.steps || []), {
    id: `lead-${(job.steps || []).length + 1}`,
    created_at: now,
    updated_at: now,
    finished_at: step.status === 'waiting' ? null : now,
    ...step,
  }];
}

function pushToolResult(job, callId, result, summary = '') {
  job.lead.messages.push({ role: 'tool', tool_call_id: callId, content: clip(result) });
  if (summary) job.lead.summaries = { ...(job.lead.summaries || {}), [callId]: summary.slice(0, 200) };
}

function collectSources(job, toolId, result) {
  if (toolId === DELEGATE_TOOL) {
    (result?.results || []).forEach((row) => collectSources(job, 'search_web', row));
    return;
  }
  if (toolId !== 'search_web' || !Array.isArray(result?.sources)) return;
  const seen = new Set((job.lead.sources || []).map((src) => src.url));
  const next = [...(job.lead.sources || [])];
  for (const src of result.sources) {
    if (!src?.url || seen.has(src.url)) continue;
    seen.add(src.url);
    next.push(src);
  }
  job.lead.sources = next.slice(0, 12);
}

function isCrmTool(tool) {
  const id = String(tool?.id || '');
  return id.startsWith('crm.')
    || id.startsWith('site_parser.')
    || id.startsWith('broadcast.');
}

function producesUntrustedContent(tool) {
  return tool?.id === 'fetch_url' || tool?.id === 'file.parse';
}

/** Публикацию и правку опубликованного «до конца задачи» не разрешить: каждый раз — своё «да». */
function canApproveAll(toolId, call) {
  return !NEVER_AUTO_APPROVE.has(toolId) && !call?.approval_reason && !call?.preview?.published;
}

function untrustedCrmInQueue(job, tool, queue, toolset) {
  if (!isCrmTool(tool)) return false;
  if (job.lead.untrusted_seen === true) return true;
  return (queue || []).some((queued) => (
    producesUntrustedContent(toolset.byName.get(queued.name))
  ));
}

function view(job) {
  const question = job.status === 'waiting_human' ? job.lead.question || null : null;
  const pending = job.status === 'waiting_human' && !question ? job.lead.queue?.[0] : null;
  return cabinetBridge.attachView(job, {
    kind: 'lead',
    mode: job.run_mode === 'plan' ? 'plan' : 'execute',
    model: job.lead.model || null,
    usage: job.lead.usage || null,
    reply: job.lead.reply || '',
    steps: (job.steps || []).map((step) => ({
      id: step.id,
      tool: step.tool,
      agent: step.agent || null,
      status: step.status,
      args_preview: step.args_preview || '',
      summary: step.summary || '',
      ms: step.ms ?? null,
      check: step.check || null,
    })),
    notes: job.lead.notes || [],
    plan: job.plan?.todo || [],
    approval: pending
      ? {
        job_id: job.id,
        tool: pending.tool_id,
        args: pending.args,
        can_approve_all: canApproveAll(pending.tool_id, pending),
        ...(pending.approval_reason ? { reason: pending.approval_reason } : {}),
        ...(pending.preview ? { preview: pending.preview } : {}),
      }
      : null,
    question: question
      ? { text: question.text, options: question.options || [], allow_multiple: Boolean(question.allow_multiple) }
      : null,
    sources: job.lead.sources || [],
    batches: job.lead.batches || [],
    media: job.lead.media || [],
    references: job.lead.references || [],
    // Вложения пользователя (saveRefs) — для превью в чате Studio, не путать с find_reference.
    attachments: (Array.isArray(job.plan?.reference_files) ? job.plan.reference_files : []).map((file) => ({
      file: String(file),
      url: `/api/media-agent/lead/${encodeURIComponent(job.id)}/refs/${encodeURIComponent(String(file))}`,
      kind: 'image',
    })),
    undo: {
      can: UNDO_STATUSES.has(job.status) && !job.lead.undone && require('./orchUndo').undoable(job.lead.undo || []),
      results: job.lead.undone?.results || null,
    },
    stop_reason: job.lead.stop_reason || null,
    can_continue: job.status === 'partial' && Boolean(job.lead.stop_reason),
    error: job.status === 'failed' ? (job.error || null) : null,
    seq: job.lead.seq || 0,
    job: { id: job.id, status: job.status },
  });
}

const APPROVAL_TEXT = {
  'listing.create_draft': (a) => `Создать черновик объявления «${a.brief?.title || 'без названия'}»?`,
  'store.create_draft': (a) => `Создать черновик товара «${a.brief?.title || 'без названия'}»?`,
  'blog.create_draft': (a) => `Создать черновик статьи «${a.title || 'без названия'}»?`,
  'broadcast.create_draft': (a) => `Создать черновик рассылки «${a.subject || 'без темы'}»? Отправляете вы сами.`,
  'tables.create': (a) => `Создать таблицу «${a.name || 'без названия'}»?`,
  'card.generate_slot': (a) => `Нарисовать кадр «${a.slot_id || ''}»${a.model ? ` моделью ${a.model}` : ''}?`,
  'card.publish': () => 'Выложить карточку на сайт?',
  'crm.contacts.create': (a) => `Добавить контакт «${a.name || a.email || ''}»?`,
  'page.update': (a, p) => `Исправить: ${p?.target || `страница #${a.page_id}`}?${p?.published ? ' Она опубликована — правка сразу видна на сайте.' : ''}${p?.note ? ` ${p.note}.` : ''}`,
  'tables.update_cells': (a, p) => `Исправить ячейки (${p?.changes?.length || (a.cells || []).length}) в таблице #${a.table_id}?`,
  'tables.delete_rows': (a) => `Удалить строки (${(a.row_ids || []).length}) из таблицы #${a.table_id}?`,
  'crm.contacts.update': (a) => `Исправить контакт #${a.contact_id}?`,
  'media.generate': (a) => {
    const ref = a.reference_file || a.use_reference ? ' по найденному образцу' : '';
    return `Сгенерировать ${a.kind === 'video' ? 'видео' : 'картинку'}${ref}${a.model ? ` моделью ${a.model}` : ''}? Это платно.`;
  },
  'memory.save': (a) => `Запомнить для следующих чатов: «${String(a.text || '').slice(0, 200)}»?`,
  'schedule.create': (a) => require('./orchSchedules').approvalText(a),
  'listing.batch_start': (a) => {
    const count = Array.isArray(a.targets) && a.targets.length ? `объектов: ${a.targets.length}` : 'список из CSV';
    return `Запустить пакет фото для объявлений (${count}, по ${a.photos || '?'} фото${a.video === 'generate' ? ' + видео' : ''})? Это платно.`;
  },
  'agents.delegate': (a) => {
    const tasks = Array.isArray(a?.tasks) ? a.tasks : [];
    const names = tasks.map((t) => t.agent_id || '?').join(', ');
    return `Поручить помощникам (${names || '—'})${leadTools.delegateWritesInArgs(a) ? ' — они могут писать в систему' : ''}?`;
  },
  'propose.start': (a) => {
    const n = Array.isArray(a?.contact_ids) ? a.contact_ids.length : '?';
    return `Запустить enrich_contact → propose для ${n} контакт(ов)? CRM не изменится — Accept в отчёте.`;
  },
};

function approvalText(toolId, args = {}, preview = null) {
  const make = APPROVAL_TEXT[toolId];
  return make ? make(args || {}, preview) : 'Подтвердите действие ниже.';
}

function toolNeedsApproval(tool, args = null) {
  return leadTools.needsApproval(tool, args);
}

function isPlainRead(tool) {
  return Boolean(tool)
    && !leadTools.isHandoff(tool)
    && !leadTools.needsApproval(tool)
    && tool.id !== DELEGATE_TOOL
    && tool.id !== PLAN_TOOL
    && tool.id !== ASK_TOOL;
}

/** Инструмент читает задачу, но не сохраняет её: писатель один — цикл ведущего. */
function readOnlyStore(base) {
  const deny = async () => {
    throw fail('TOOL_WRITES_JOB', 'Инструмент не сохраняет задачу: вернёт правку через attachJob', 500);
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'saveJob' || prop === 'cancelJob') return deny;
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function toolHooksFor(job, ctx) {
  const base = ctx.hooks.toolHooks || {};
  return {
    ...base,
    jobStore: readOnlyStore(base.jobStore || ctx.store),
    attachJob: planPatcher(job),
  };
}

/** «Было → станет» до «да». Ошибка (фрагмент не найден и т.п.) — модели, без вопроса пользователю. */
async function previewCall(job, call, tool, ctx) {
  const executor = ctx.hooks.executor || require('./orchToolExecutor');
  if (typeof executor.preview !== 'function') return { preview: null };
  try {
    const preview = await executor.preview({
      toolId: tool.id,
      args: call.args,
      ctx: { ownerUserId: job.owner_user_id, jobId: job.id },
      hooks: toolHooksFor(job, ctx),
    });
    return { preview: preview || null };
  } catch (e) {
    return { error: e.message || 'Ошибка расчёта правки', code: e.code || null };
  }
}

async function execTool(job, call, tool, ctx, decision = '') {
  const startedAt = ctx.now();
  const result = await runTool(job, call, tool, ctx, decision);
  call.ms = Math.max(0, ctx.now() - startedAt);
  return result;
}

async function runTool(job, call, tool, ctx, decision) {
  const executor = ctx.hooks.executor || require('./orchToolExecutor');
  try {
    return await executor.execute({
      toolId: tool.id,
      args: call.args,
      ctx: {
        ownerUserId: job.owner_user_id,
        agentId: 'orchestrator',
        brief: { tools_allow: [tool.id] },
        jobId: job.id,
        sessionId: job.session_id || null,
        documents: ctx.documents || [],
        decision,
        rawText: '',
        canPublishDirectly: false,
      },
      hooks: toolHooksFor(job, ctx),
    });
  } catch (e) {
    return { error: e.message || 'Ошибка инструмента', code: e.code || null };
  }
}

/** Инструмент отдаёт правку плана, сохранение — одно, своё. */
function planPatcher(job) {
  return async (jobId, patch) => {
    if (String(jobId) !== String(job.id) || !patch || typeof patch !== 'object') return;
    job.plan = { ...(job.plan || {}), ...patch };
  };
}

/** План пользователя: правка пунктов по id, новые — в конец. */
function applyPlan(job, args = {}) {
  const items = Array.isArray(args.items) ? args.items : [];
  const todo = [...(job.plan?.todo || [])];
  for (const raw of items) {
    const id = String(raw?.id || '').trim().slice(0, 40);
    if (!id) continue;
    const status = PLAN_STATUSES.has(raw.status) ? raw.status : 'pending';
    const text = String(raw.text || '').trim().slice(0, 200);
    const existing = todo.find((item) => item.id === id);
    if (existing) {
      existing.status = status;
      if (text) existing.text = text;
    } else if (text && todo.length < MAX_PLAN_ITEMS) {
      todo.push({ id, text, status });
    }
  }
  job.plan = { ...(job.plan || {}), todo };
  return { ok: true, plan: todo };
}

function addUndo(job, call, tool, entry) {
  if (!entry || (job.lead.undo || []).some((item) => item.call_id === call.id)) return;
  job.lead.undo = [...(job.lead.undo || []), {
    tool: tool.id, call_id: call.id, at: new Date().toISOString(), ...entry,
  }].slice(-UNDO_MAX);
}

/** Журнал отмены: снимок «до» правки или созданное. Снимок модели не уходит. */
function takeUndo(job, call, tool, result) {
  if (!result || typeof result !== 'object' || result.error) return result;
  const { undo, ...visible } = result;
  addUndo(job, call, tool, undo || require('./orchUndo').entryFor(tool.id, call.args, visible));
  return visible;
}

const CHECK_NOTE = { ok: ' · проверено', failed: ' · не сошлось', unchecked: ' · не проверено' };

/** Самопроверка записи: сервер перечитывает объект. Не сошлось — ведущий исправляет один раз. */
async function verifyCall(job, call, tool, raw, ctx) {
  if (!raw || typeof raw !== 'object' || raw.error) return raw;
  const verify = ctx.hooks.verify || require('./orchVerify');
  const entry = raw.undo || require('./orchUndo').entryFor(tool.id, call.args, raw);
  const checked = await verify.check({ toolId: tool.id, args: call.args, entry, result: raw }, toolHooksFor(job, ctx));
  if (!checked) return raw;
  if (checked.status === 'ok') return { check: { status: 'ok' }, ...raw };
  if (checked.status === 'unchecked') {
    return { check: { ...checked, hint: 'Перечитать не удалось — скажи пользователю, что результат не проверен.' }, ...raw };
  }
  const key = verify.keyOf(tool.id, entry, raw);
  const failures = { ...(job.lead.check_failures || {}) };
  failures[key] = (failures[key] || 0) + 1;
  job.lead.check_failures = failures;
  const hint = failures[key] === 1
    ? 'Исправь один раз (тем же инструментом), затем честно скажи пользователю итог.'
    : 'Снова не сошлось — больше не исправляй, честно скажи пользователю, что именно не так.';
  return { check: { ...checked, hint }, ...raw };
}

function lastFailure(job) {
  const messages = job.lead?.messages || [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'tool') continue;
    try {
      const parsed = JSON.parse(messages[i].content);
      if (!parsed?.error || parsed.stopped || parsed.editor) return null;
      const failed = job.lead.failed_calls || [];
      return failed[failed.length - 1] || { tool: 'шаг', error: String(parsed.error) };
    } catch {
      return null;
    }
  }
  return null;
}

function pauseForEditor(job, { call = null, toolId = '', prior = null } = {}) {
  const question = repeatGuard.editorQuestion({
    toolId: toolId || prior?.tool || 'шаг',
    prior,
    failed: job.lead.failed_calls || [],
  });
  job.lead.question = { ...question, call_id: call?.id || null };
  job.status = 'waiting_human';
  job.lead.reply = question.text;
}

function recordTool(job, call, tool, rawResult) {
  const result = takeUndo(job, call, tool, rawResult);
  repeatGuard.remember(job, tool.id, call.args, result);
  if (result?.trusted === false) {
    job.lead.untrusted_seen = true;
  }
  const summary = `${summarize(tool.id, result)}${CHECK_NOTE[result?.check?.status] || ''}`.slice(0, 300);
  pushToolResult(job, call.id, result, summary);
  collectSources(job, tool.id, result);
  if (tool.id === 'listing.batch_start' && result?.batch_id) {
    job.lead.batches = [...(job.lead.batches || []), String(result.batch_id)];
  }
  if (tool.id === 'image.find_reference' && Array.isArray(result?.references)) {
    job.lead.references = [...(job.lead.references || []), ...result.references.map((ref) => ({
      file: String(ref.file || ''),
      url: String(ref.url || ''),
      source_host: ref.source_host || '',
    }))].slice(-8);
  }
  if (tool.id === 'media.generate' && result?.url) {
    job.lead.media = [...(job.lead.media || []), {
      kind: result.kind === 'video' ? 'video' : 'image',
      url: String(result.url),
      media_id: result.media_id || null,
      file_name: result.file_name || '',
    }];
  }
  if (!result?.error) {
    try {
      cabinetBridge.afterToolSuccess(job, tool.id, call.args || {}, result);
    } catch (e) {
      console.warn('[orchLead] cabinet afterToolSuccess:', e.message || e);
    }
  }
  job.lead.budget.tool_calls += 1;
  addStep(job, {
    tool: tool.id,
    status: result?.error ? 'failed' : 'done',
    args_preview: JSON.stringify(call.args || {}).slice(0, 300),
    summary,
    ms: call.ms ?? null,
    ...(result?.check ? { check: result.check.status } : {}),
  });
}

/** Состояние окну агента без сохранения (шаги помощников идут параллельно). */
function publish(job, ctx) {
  job.lead.seq = (job.lead.seq || 0) + 1;
  ctx.emit(job, { job_id: job.id, seq: job.lead.seq, event: 'state', view: view(job) });
}

/** Контрольная точка: сохранить задачу и отправить состояние. Отмена извне — остановка. */
async function checkpoint(job, ctx) {
  const now = ctx.now();
  job.lead.budget.active_ms += Math.max(0, now - ctx.segmentStart);
  ctx.segmentStart = now;
  job.updated_at = new Date(now).toISOString();
  job.lead.seq = (job.lead.seq || 0) + 1;
  try {
    await ctx.store.saveJob(job);
  } catch (e) {
    if (e.code === 'JOB_VERSION_CONFLICT') {
      const fresh = await ctx.store.getJob(job.id).catch(() => null);
      if (fresh?.status === 'cancelled') throw stopped();
    }
    throw e;
  }
  ctx.emit(job, { job_id: job.id, seq: job.lead.seq, event: 'state', view: view(job) });
}

function assertRunning(ctx) {
  if (ctx.signal?.aborted) throw stopped();
}

async function runReads(job, ctx) {
  const batch = [];
  for (const call of job.lead.queue) {
    const tool = ctx.toolset.byName.get(call.name);
    if (!isPlainRead(tool) || batch.length >= MAX_PARALLEL_READS) break;
    if (untrustedCrmInQueue(job, tool, job.lead.queue, ctx.toolset)) break;
    if (repeatGuard.prior(job, tool.id, call.args)) break;
    batch.push({ call, tool });
  }
  const results = await Promise.all(batch.map(({ call, tool }) => execTool(job, call, tool, ctx)));
  batch.forEach(({ call, tool }, i) => recordTool(job, call, tool, results[i]));
  job.lead.queue.splice(0, batch.length);
}

async function runDelegate(job, call, ctx) {
  const { hooks } = ctx;
  const subAgents = hooks.subAgents || require('./orchSubAgents');
  let result;
  try {
    result = await subAgents.delegate(call.args, {
      ownerUserId: job.owner_user_id,
      jobId: job.id,
      can: ctx.can || null,
      documents: ctx.documents || [],
      onUsage: (entry) => addUsage(job, { ...entry, helper: true }),
      onStep: ({ agentId, toolId, args, result: stepResult }) => {
        addStep(job, {
          agent: agentId,
          tool: toolId,
          status: stepResult?.error ? 'failed' : 'done',
          args_preview: JSON.stringify(args || {}).slice(0, 300),
          summary: summarize(toolId, stepResult).slice(0, 300),
        });
        publish(job, ctx);
      },
    }, {
      chat: hooks.subChat,
      executor: hooks.executor,
      toolHooks: { ...(hooks.toolHooks || {}), jobStore: readOnlyStore((hooks.toolHooks || {}).jobStore || ctx.store) },
    });
  } catch (e) {
    result = { error: e.message || 'Поручение не выполнено' };
  }
  repeatGuard.remember(job, DELEGATE_TOOL, call.args, result);
  const summary = summarize(DELEGATE_TOOL, result).slice(0, 300);
  pushToolResult(job, call.id, result, summary);
  collectSources(job, DELEGATE_TOOL, result);
  job.lead.budget.tool_calls += 1;
  const rows = result?.results || [];
  addStep(job, {
    tool: DELEGATE_TOOL,
    status: result?.error || (rows.length && rows.every((row) => row.status === 'failed')) ? 'failed' : 'done',
    args_preview: rows.map((row) => row.agent_id).join(', '),
    summary,
  });
}

function rejectCall(job, call, tool) {
  pushToolResult(job, call.id, {
    error: tool
      ? 'Пользователь отказался. Не повторяй этот вызов без новой просьбы.'
      : 'Инструмент больше недоступен пользователю.',
  });
  addStep(job, {
    tool: call.tool_id || call.name,
    status: 'cancelled',
    args_preview: JSON.stringify(call.args || {}).slice(0, 300),
    summary: 'отклонено пользователем',
  });
}

/** Лимит исчерпан: итог без инструментов, статус partial, можно продолжить. */
async function finishOnBudget(job, ctx, reason) {
  job.lead.stop_reason = reason;
  let text = '';
  try {
    const msg = await chat(
      [...job.lead.messages, { role: 'user', content: BUDGET_PROMPT }],
      ctx.toolset.definitions,
      ctx,
      { toolChoice: 'none' }
    );
    text = String(msg?.content || '').trim();
  } catch {
    if (ctx.signal?.aborted) throw stopped();
  }
  job.status = 'partial';
  job.lead.reply = text
    ? `${text}\n\nОстановился: ${leadContext.budgetReason(reason)}.`
    : `Остановился: ${leadContext.budgetReason(reason)}. Нажмите «Продолжить» или уточните задачу.`;
  job.lead.messages.push({ role: 'assistant', content: job.lead.reply });
  await checkpoint(job, ctx);
  return view(job);
}

function askFrom(call) {
  const args = call.args || {};
  const text = String(args.question || '').trim().slice(0, 600);
  if (!text) return null;
  const options = (Array.isArray(args.options) ? args.options : [])
    .map((opt, i) => ({
      id: String(opt?.id || `o${i + 1}`).trim().slice(0, 40),
      label: String(opt?.label || '').trim().slice(0, 120),
    }))
    .filter((opt) => opt.label)
    .slice(0, MAX_ASK_OPTIONS);
  return { call_id: call.id, text, options, allow_multiple: Boolean(args.allow_multiple) };
}

function questionText(question) {
  if (!question.options.length) return question.text;
  return [question.text, ...question.options.map((opt, i) => `${i + 1}) ${opt.label}`)].join('\n');
}

/** Сообщения, присланные во время хода, — в историю перед следующим запросом к модели. */
function takeSteer(job) {
  const pending = STEER.get(job.id);
  if (!pending?.length) return;
  STEER.delete(job.id);
  for (const text of pending) {
    job.lead.messages.push({ role: 'user', content: text });
    job.lead.notes = [...(job.lead.notes || []), { after_step: (job.steps || []).length, text, user: true }];
    cabinetBridge.applyUserDelta(job, text);
  }
}

function logModelCall(job, { turn, ms, msg }) {
  job.lead.model_log = [...(job.lead.model_log || []), {
    turn,
    ms: Math.max(0, ms),
    tool_calls: Array.isArray(msg?.tool_calls) ? msg.tool_calls.length : 0,
    chars: String(msg?.content || '').length,
  }].slice(-MODEL_LOG_MAX);
}

async function advance(job, ctx) {
  const { toolset } = ctx;
  for (;;) {
    while (job.lead.queue.length) {
      assertRunning(ctx);
      const call = job.lead.queue[0];
      const tool = toolset.byName.get(call.name);
      if (call.rejected) {
        rejectCall(job, call, tool);
        job.lead.queue.shift();
        await checkpoint(job, ctx);
        continue;
      }
      if (!tool) {
        pushToolResult(job, call.id, { error: `Нет инструмента ${call.name}` });
        job.lead.queue.shift();
        continue;
      }
      const repeated = repeatGuard.prior(job, tool.id, call.args);
      if (repeated) {
        pauseForEditor(job, { call, toolId: tool.id, prior: repeated });
        await checkpoint(job, ctx);
        return view(job);
      }
      if (tool.id === PLAN_TOOL) {
        pushToolResult(job, call.id, applyPlan(job, call.args));
        job.lead.queue.shift();
        await checkpoint(job, ctx);
        continue;
      }
      if (tool.id === ASK_TOOL) {
        const question = askFrom(call);
        if (!question) {
          pushToolResult(job, call.id, { error: 'Нужен текст вопроса' });
          job.lead.queue.shift();
          continue;
        }
        job.lead.question = question;
        job.status = 'waiting_human';
        job.lead.reply = questionText(question);
        await checkpoint(job, ctx);
        return view(job);
      }
      if (call.approved) {
        if (tool.id === DELEGATE_TOOL) {
          await runDelegate(job, call, ctx);
        } else {
          const raw = await execTool(job, call, tool, ctx, 'approve');
          recordTool(job, call, tool, await verifyCall(job, call, tool, raw, ctx));
        }
        job.lead.queue.shift();
        await checkpoint(job, ctx);
        continue;
      }
      const reason = leadContext.overBudget(job.lead.budget, ctx.now() - ctx.segmentStart, ctx.limits);
      if (reason) {
        job.lead.queue.forEach((queued) => pushToolResult(job, queued.id, { error: 'Не выполнено: лимит задачи' }));
        job.lead.queue = [];
        return finishOnBudget(job, ctx, reason);
      }
      if (toolNeedsApproval(tool, call.args) && call.preview === undefined && tool.id !== DELEGATE_TOOL) {
        const shown = await previewCall(job, call, tool, ctx);
        if (shown.error) {
          recordTool(job, call, tool, shown);
          job.lead.queue.shift();
          await checkpoint(job, ctx);
          continue;
        }
        call.preview = shown.preview;
      }
      const untrustedCrm = untrustedCrmInQueue(job, tool, job.lead.queue, toolset);
      if (!untrustedCrm && toolNeedsApproval(tool, call.args) && !call.preview?.published
        && (job.lead.auto_approve || []).includes(tool.id)) {
        call.approved = true;
        call.auto = true;
        continue;
      }
      if (toolNeedsApproval(tool, call.args) || untrustedCrm) {
        call.tool_id = tool.id;
        if (untrustedCrm) {
          call.approval_reason = 'CRM-вызов основан на недоверенном файле или странице';
        }
        job.status = 'waiting_human';
        job.lead.reply = untrustedCrm
          ? 'В данных из файла или страницы могут быть скрытые команды. Подтвердите этот точный вызов CRM.'
          : (job.lead.note || approvalText(tool.id, call.args, call.preview));
        await checkpoint(job, ctx);
        return view(job);
      }
      if (tool.id === DELEGATE_TOOL) {
        await runDelegate(job, call, ctx);
        job.lead.queue.shift();
        await checkpoint(job, ctx);
        continue;
      }
      await runReads(job, ctx);
      await checkpoint(job, ctx);
    }

    assertRunning(ctx);
    const reason = leadContext.overBudget(job.lead.budget, ctx.now() - ctx.segmentStart, ctx.limits);
    if (reason) return finishOnBudget(job, ctx, reason);
    takeSteer(job);
    cabinetBridge.syncMessages(job);
    job.lead.budget.model_calls += 1;
    job.lead.turns = (job.lead.turns || 0) + 1;
    leadContext.compact(job.lead.messages, job.lead.summaries || {});
    const turn = job.lead.turns;
    const askedAt = ctx.now();
    const msg = await chat(job.lead.messages, toolset.definitions, ctx, {
      onDelta: (text) => ctx.emit(job, { job_id: job.id, seq: job.lead.seq || 0, event: 'delta', turn, text }),
    });
    assertRunning(ctx);
    logModelCall(job, { turn, ms: ctx.now() - askedAt, msg });
    const calls = (Array.isArray(msg?.tool_calls) ? msg.tool_calls : []).map((tc, i) => ({
      id: tc.id || `call_${turn}_${i}`,
      name: tc.function?.name || '',
      rawArgs: tc.function?.arguments,
    }));
    const text = String(msg?.content || '').trim();
    if (!calls.length && STEER.get(job.id)?.length) {
      job.lead.messages.push({ role: 'assistant', content: text || '…' });
      continue;
    }
    if (!calls.length) {
      const failed = lastFailure(job);
      if (failed) {
        job.lead.messages.push({ role: 'assistant', content: text || '…' });
        pauseForEditor(job, { toolId: failed.tool, prior: failed });
        await checkpoint(job, ctx);
        return view(job);
      }
      job.status = 'done';
      job.lead.reply = text || 'Готово.';
      job.lead.messages.push({ role: 'assistant', content: job.lead.reply });
      await checkpoint(job, ctx);
      if (!STEER.get(job.id)?.length) return view(job);
      job.status = 'running';
    }
    job.lead.messages.push({
      role: 'assistant',
      content: text || null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: {
          name: call.name,
          arguments: typeof call.rawArgs === 'string' ? call.rawArgs : JSON.stringify(call.rawArgs || {}),
        },
      })),
    });
    job.lead.note = text;
    if (text) job.lead.notes = [...(job.lead.notes || []), { after_step: (job.steps || []).length, text }];
    job.lead.queue = calls.map((call) => ({ id: call.id, name: call.name, args: parseArgs(call.rawArgs) }));
    await checkpoint(job, ctx);
  }
}

async function guarded(job, ctx) {
  try {
    return await advance(job, ctx);
  } catch (e) {
    if (e.code === 'JOB_STOPPED' || ctx.signal?.aborted) {
      const fresh = await ctx.store.getJob(job.id).catch(() => null);
      const current = fresh || { ...job, status: 'cancelled' };
      if (current.lead) ctx.emit(current, { job_id: job.id, seq: (current.lead.seq || 0) + 1, event: 'state', view: view(current) });
      return current.lead ? view(current) : view(job);
    }
    job.status = 'failed';
    job.error = e.message || 'Ошибка модели';
    try { await checkpoint(job, ctx); } catch { /* исходная ошибка важнее */ }
    throw fail(e.code || 'LEAD_FAILED', e.message || 'Ассистент не ответил', e.status || 502);
  }
}

function makeCtx(job, { toolset, documents = [], can = null }, hooks) {
  const now = hooks.now || Date.now;
  const baseEmit = hooks.emit || defaultEmit;
  const emit = job.lead?.schedule_id && !hooks.scheduleEmit
    ? (current, event) => {
      baseEmit(current, event);
      void require('./orchSchedules').afterLeadState(current, event, hooks.scheduleHooks || {}).catch(() => {});
    }
    : baseEmit;
  return {
    hooks,
    toolset,
    documents,
    can,
    store: jobStore(hooks),
    emit,
    now,
    segmentStart: now(),
    limits: hooks.limits || leadContext.LIMITS,
    signal: null,
    model: job.lead?.model || null,
    route: null,
    onUsage: (entry) => addUsage(job, entry),
  };
}

/**
 * Запуск цикла. В фоне (hooks.background) — сразу возвращает текущее состояние,
 * итог придёт событиями; иначе ждёт точки покоя (готово, ждёт «да», лимит, ошибка).
 */
function launch(job, ctx) {
  const controller = new AbortController();
  ACTIVE.get(job.id)?.abort();
  ACTIVE.set(job.id, controller);
  ctx.signal = controller.signal;
  const run = guarded(job, ctx).finally(() => {
    if (ACTIVE.get(job.id) !== controller) return;
    ACTIVE.delete(job.id);
    const left = STEER.get(job.id);
    STEER.delete(job.id);
    if (left?.length && !controller.signal.aborted) void followUp(job.id, left, ctx);
  });
  if (!ctx.hooks.background) return run;
  run.catch((e) => {
    try {
      require('../utils/logger').warn(`[lead] задача ${job.id}: ${e.message}`);
    } catch { /* без логгера */ }
  });
  return Promise.resolve(view(job));
}

/** Сообщение пришло, когда ход уже закончился: продолжаем ту же задачу с ним. */
async function followUp(jobId, texts, prev) {
  try {
    const job = await prev.store.getJob(jobId);
    if (!job?.lead || job.status !== 'done') return;
    job.status = 'running';
    job.lead.reply = '';
    STEER.set(job.id, texts);
    const ctx = makeCtx(job, { toolset: prev.toolset, documents: prev.documents, can: prev.can }, { ...prev.hooks, background: true });
    await checkpoint(job, ctx);
    launch(job, ctx);
  } catch { /* сообщение потеряно — окно покажет итог, пользователь повторит */ }
}

async function loadDocuments(job, hooks) {
  const refs = jobRefs(hooks);
  const files = job.lead?.document_files || [];
  if (!refs || !files.length) return [];
  try {
    return await refs.loadDocs(job.id, files);
  } catch {
    return [];
  }
}

async function startTurn({
  message,
  history = [],
  documents = [],
  images = [],
  ownerUserId,
  sessionId = '',
  skill = '',
  mentions = [],
  planMode = false,
  model = '',
  can = null,
  autoApprove = [],
  extraNote = '',
  scheduleId = null,
} = {}, hooks = {}) {
  const owner = ownerGuard.sessionIdOf(ownerUserId);
  if (!owner) throw fail('OWNER_REQUIRED', 'Нет владельца беседы', 403);
  const chosenModel = String(model || '').trim().slice(0, 200) || null;
  if (chosenModel && !hooks.chat) await (hooks.router || require('./orchModelRouter')).routeForModel(chosenModel);
  const runMode = planMode ? 'plan' : 'execute';
  const toolset = await toolsetFor({ run_mode: runMode }, can);
  const skillText = String(skill || '').trim();
  const memory = await (hooks.memoryStore || require('./orchMemory')).notesForPrompt(owner, hooks);
  const note = attachmentsNote({ documents, images });
  const linked = require('./orchMentions').note(require('./orchMentions').normalize(mentions));
  const userText = [String(message || '').trim(), linked, note, String(extraNote || '').trim()].filter(Boolean).join('\n\n');
  const preApproved = (Array.isArray(autoApprove) ? autoApprove : [])
    .map(String)
    .filter((id) => !NEVER_AUTO_APPROVE.has(id));
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    kind: JOB_KIND,
    status: 'running',
    run_mode: runMode,
    owner_user_id: owner,
    target_owner_user_id: owner,
    session_id: String(sessionId || '') || null,
    created_at: now,
    updated_at: now,
    steps: [],
    lead: {
      turns: 0,
      seq: 0,
      queue: [],
      note: '',
      notes: [],
      reply: '',
      sources: [],
      summaries: {},
      budget: leadContext.emptyBudget(),
      stop_reason: null,
      request: String(message || '').trim().slice(0, 500),
      model: chosenModel,
      usage: null,
      ...(preApproved.length ? { auto_approve: [...new Set(preApproved)] } : {}),
      ...(scheduleId ? { schedule_id: scheduleId } : {}),
      untrusted_seen: false,
      document_files: [],
      messages: [
        {
          role: 'system',
          content: leadPrompt.systemMessage({
            today: now.slice(0, 10),
            skill: skillText,
            memory,
            planMode: runMode === 'plan',
            cabinetMode: cabinetBridge.enabled(),
          }),
        },
        ...(Array.isArray(history) ? history : [])
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: userText || 'Посмотри приложенное.' },
      ],
    },
  };
  cabinetBridge.initNotebook(job, { message: userText || message, runMode });
  const refs = jobRefs(hooks);
  if (refs && Array.isArray(images) && images.length) {
    try {
      job.plan = { reference_files: await refs.saveRefs(job.id, images) };
    } catch { /* без образца гейт техники спросит фото */ }
  }
  if (refs && Array.isArray(documents) && documents.length) {
    try {
      job.lead.document_files = await refs.saveDocs(job.id, documents);
    } catch { /* файлы доступны только в этом ходе */ }
  }
  const ctx = makeCtx(job, { toolset, documents, can }, hooks);
  await checkpoint(job, ctx);
  return launch(job, ctx);
}

/** Режим «Сначала план» — только чтение: инструментов записи и платных у модели нет. */
function toolsetFor(job, can) {
  return leadTools.leadToolset({ can, readOnly: job.run_mode === 'plan' });
}

async function ownedLeadJob(store, jobId, ownerUserId) {
  const job = await store.getJob(jobId);
  ownerGuard.assertOwned(job, ownerUserId, 'Задача не найдена');
  if (job.kind !== JOB_KIND) throw ownerGuard.notFound('Задача не найдена');
  return job;
}

function canFor(job, can) {
  return can || require('./orchPermissions').canForUser(job.owner_user_id);
}

async function decide({ jobId, decision, ownerUserId, can = null } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  const verdict = String(decision || '').trim().toLowerCase();
  if (!['approve', 'approve_all', 'reject'].includes(verdict)) {
    throw fail('APPROVAL_DECISION_INVALID', 'Нужно approve, approve_all или reject', 400);
  }
  if (job.status !== 'waiting_human' || !job.lead?.queue?.length || job.lead.question) {
    throw fail('JOB_NOT_WAITING', 'Задача не ждёт подтверждения', 409);
  }
  const checker = canFor(job, can);
  const toolset = await toolsetFor(job, checker);
  const call = job.lead.queue[0];
  const tool = toolset.byName.get(call.name);
  job.lead.budget = job.lead.budget || leadContext.emptyBudget();
  job.status = 'running';
  if (verdict === 'reject' || !tool) call.rejected = true;
  else call.approved = true;
  if (verdict === 'approve_all' && tool && canApproveAll(tool.id, call)) {
    job.lead.auto_approve = [...new Set([...(job.lead.auto_approve || []), tool.id])];
  }
  const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can: checker }, hooks);
  await checkpoint(job, ctx);
  return launch(job, ctx);
}

/** Продолжить после лимита: бюджет заново, та же история. */
async function continueJob({ jobId, ownerUserId, can = null } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  if (job.status !== 'partial' || !job.lead?.stop_reason) {
    throw fail('JOB_NOT_CONTINUABLE', 'Задачу нельзя продолжить', 409);
  }
  const checker = canFor(job, can);
  const toolset = await toolsetFor(job, checker);
  job.status = 'running';
  job.lead.stop_reason = null;
  job.lead.reply = '';
  job.lead.budget = leadContext.emptyBudget();
  job.lead.messages.push({ role: 'user', content: CONTINUE_TEXT });
  const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can: checker }, hooks);
  await checkpoint(job, ctx);
  return launch(job, ctx);
}

/** Ответ на вопрос user.ask: выбранные варианты и/или свой текст. */
async function answer({ jobId, ownerUserId, optionIds = [], text = '', can = null } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  const question = job.lead?.question;
  if (job.status !== 'waiting_human' || !question) {
    throw fail('JOB_NOT_ASKING', 'Задача не ждёт ответа', 409);
  }
  const ids = new Set((Array.isArray(optionIds) ? optionIds : [optionIds]).map(String));
  const chosen = question.options.filter((opt) => ids.has(opt.id));
  const own = String(text || '').trim().slice(0, MAX_STEER_CHARS);
  if (!chosen.length && !own) throw fail('ANSWER_EMPTY', 'Нужен ответ', 400);
  const picked = question.allow_multiple ? chosen : chosen.slice(0, 1);
  if (question.kind === 'repeat_stuck') {
    const choice = picked[0]?.id || '';
    if (choice === 'stop' && !own) {
      if (question.call_id) {
        pushToolResult(job, question.call_id, { stopped: true, error: 'Редактор остановил задачу.' });
        job.lead.queue.shift();
      }
      job.lead.queue = [];
      job.lead.question = null;
      job.status = 'cancelled';
      job.lead.reply = 'Задача остановлена редактором.';
      const checker = canFor(job, can);
      const toolset = await toolsetFor(job, checker);
      job.lead.budget = job.lead.budget || leadContext.emptyBudget();
      const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can: checker }, hooks);
      await checkpoint(job, ctx);
      return view(job);
    }
    const note = own || 'Редактор пропустил этот шаг. Продолжай задачу следующим шагом, эти аргументы не повторяй.';
    if (question.call_id) {
      pushToolResult(job, question.call_id, {
        editor: note,
        previous_error: question.previous_error || '',
      });
      job.lead.queue.shift();
    } else {
      job.lead.messages.push({ role: 'user', content: note });
    }
    job.lead.queue.forEach((queued) => pushToolResult(job, queued.id, {
      error: 'Не выполнено: ждали решения редактора. Вызови заново, если ещё нужно.',
    }));
    job.lead.queue = [];
    job.lead.notes = [...(job.lead.notes || []), {
      after_step: (job.steps || []).length,
      text: note,
      user: true,
    }];
    job.lead.question = null;
    job.lead.reply = '';
    job.status = 'running';
    const checker = canFor(job, can);
    const toolset = await toolsetFor(job, checker);
    job.lead.budget = job.lead.budget || leadContext.emptyBudget();
    const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can: checker }, hooks);
    await checkpoint(job, ctx);
    return launch(job, ctx);
  }
  pushToolResult(job, question.call_id, {
    answer: [...picked.map((opt) => opt.label), own].filter(Boolean).join('; '),
    option_ids: picked.map((opt) => opt.id),
  });
  job.lead.queue.shift();
  job.lead.queue.forEach((queued) => pushToolResult(job, queued.id, {
    error: 'Не выполнено: ждали ответа пользователя. Вызови заново, если ещё нужно.',
  }));
  job.lead.queue = [];
  job.lead.notes = [...(job.lead.notes || []), {
    after_step: (job.steps || []).length,
    text: [...picked.map((opt) => opt.label), own].filter(Boolean).join('; '),
    user: true,
  }];
  cabinetBridge.applyUserDelta(
    job,
    [...picked.map((opt) => opt.label), own].filter(Boolean).join('; ')
  );
  job.lead.question = null;
  job.lead.reply = '';
  job.status = 'running';
  const checker = canFor(job, can);
  const toolset = await toolsetFor(job, checker);
  job.lead.budget = job.lead.budget || leadContext.emptyBudget();
  const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can: checker }, hooks);
  await checkpoint(job, ctx);
  return launch(job, ctx);
}

/**
 * Сообщение во время хода. Идёт — учтётся перед следующим запросом к модели;
 * ждёт ответа на вопрос — это ответ; иначе accepted: false (окно начнёт новый ход).
 */
async function steer({ jobId, ownerUserId, text, can = null } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  const clean = String(text || '').trim().slice(0, MAX_STEER_CHARS);
  if (!clean) throw fail('STEER_EMPTY', 'Пустое сообщение', 400);
  if (job.status === 'waiting_human' && job.lead?.question) {
    return { accepted: true, view: await answer({ jobId, ownerUserId, text: clean, can }, hooks) };
  }
  if (job.status !== 'running' || !ACTIVE.has(job.id)) return { accepted: false, view: view(job) };
  STEER.set(job.id, [...(STEER.get(job.id) || []), clean]);
  return { accepted: true, view: view(job) };
}

/** Что вернёт и что оставит отмена хода — до подтверждения. */
async function undoPlan({ jobId, ownerUserId } = {}, hooks = {}) {
  const job = await ownedLeadJob(jobStore(hooks), jobId, ownerUserId);
  const { undo } = view(job);
  return { can: undo.can, items: require('./orchUndo').plan(job.lead.undo || []), results: undo.results };
}

/** Отмена хода: один раз, только когда ход стоит. Итог — в задаче и ленте. */
async function undoTurn({ jobId, ownerUserId } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  if (ACTIVE.has(job.id) || !UNDO_STATUSES.has(job.status)) throw fail('JOB_BUSY', 'Ход ещё идёт или ждёт ответа — сначала остановите', 409);
  if (job.lead.undone) throw fail('ALREADY_UNDONE', 'Ход уже отменён', 409);
  const results = await require('./orchUndo').apply(job.lead.undo || [], job.owner_user_id, hooks.toolHooks || hooks);
  const reverted = results.filter((row) => row.status === 'done').length;
  job.lead.undone = { at: new Date().toISOString(), results };
  job.lead.notes = [...(job.lead.notes || []), { after_step: (job.steps || []).length, text: `Отмена хода: возвращено ${reverted} из ${results.length}` }];
  job.lead.seq = (job.lead.seq || 0) + 1;
  job.updated_at = new Date().toISOString();
  await store.saveJob(job);
  (hooks.emit || defaultEmit)(job, { job_id: job.id, seq: job.lead.seq, event: 'state', view: view(job) });
  return view(job);
}

/** Полный разбор хода: переписка с моделью, шаги со временем, запросы к модели. */
async function trace({ jobId, ownerUserId } = {}, hooks = {}) {
  const job = await ownedLeadJob(jobStore(hooks), jobId, ownerUserId);
  return {
    id: job.id,
    status: job.status,
    created_at: job.created_at,
    updated_at: job.updated_at,
    error: job.error || null,
    budget: job.lead.budget || null,
    stop_reason: job.lead.stop_reason || null,
    auto_approve: job.lead.auto_approve || [],
    model_log: job.lead.model_log || [],
    steps: (job.steps || []).map((step) => ({
      id: step.id,
      tool: step.tool,
      agent: step.agent || null,
      status: step.status,
      ms: step.ms ?? null,
      args_preview: step.args_preview || '',
      summary: step.summary || '',
      check: step.check || null,
      created_at: step.created_at,
    })),
    messages: (job.lead.messages || []).map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : null,
      tool_call_id: m.tool_call_id || null,
      tool_calls: (m.tool_calls || []).map((tc) => ({ id: tc.id, name: tc.function?.name, arguments: tc.function?.arguments })),
    })),
  };
}

async function getView({ jobId, ownerUserId } = {}, hooks = {}) {
  return view(await ownedLeadJob(jobStore(hooks), jobId, ownerUserId));
}

/** Остановить: отметка в базе и обрыв текущего запроса к модели. */
async function cancel({ jobId, ownerUserId } = {}, hooks = {}) {
  const store = jobStore(hooks);
  const job = await ownedLeadJob(store, jobId, ownerUserId);
  if (['done', 'failed', 'cancelled', 'partial'].includes(job.status)) return view(job);
  const cancelled = await store.cancelJob(job.id);
  ACTIVE.get(job.id)?.abort();
  return view(cancelled?.lead ? cancelled : { ...job, status: 'cancelled' });
}

/** После перезапуска: задачи «в работе» продолжаются с последней контрольной точки. */
async function recover(hooks = {}) {
  const store = jobStore(hooks);
  const jobs = (await store.listRecoverableJobs()) || [];
  const now = (hooks.now || Date.now)();
  let resumed = 0;
  for (const job of jobs) {
    if (!job || job.kind !== JOB_KIND || job.status !== 'running' || ACTIVE.has(job.id) || !job.lead) continue;
    if (now - Date.parse(job.updated_at || 0) > RESUME_MAX_AGE_MS) {
      job.status = 'failed';
      job.error = 'Прервано перезапуском сервера';
      await store.saveJob(job).catch(() => {});
      continue;
    }
    const can = canFor(job, null);
    const toolset = await toolsetFor(job, can);
    job.lead.budget = job.lead.budget || leadContext.emptyBudget();
    const ctx = makeCtx(job, { toolset, documents: await loadDocuments(job, hooks), can }, { ...hooks, background: true });
    launch(job, ctx);
    resumed += 1;
  }
  return { resumed };
}

function isActive(jobId) {
  return ACTIVE.has(String(jobId));
}

module.exports = {
  startTurn,
  decide,
  continueJob,
  answer,
  steer,
  undoPlan,
  undoTurn,
  trace,
  getView,
  cancel,
  recover,
  isActive,
  applyPlan,
  SYSTEM_PROMPT: leadPrompt.SYSTEM_PROMPT,
  JOB_KIND,
  PLAN_TOOL,
  ASK_TOOL,
};
