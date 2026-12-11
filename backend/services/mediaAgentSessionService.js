/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const crypto = require('crypto');
const db = require('../db');
const { canTouchSession, sessionIdOf } = require('./orchOwnerGuard');

const MAX_SESSIONS = 24;
const MAX_MESSAGES = 40;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isServerSessionId(id) {
  return UUID_RE.test(String(id || ''));
}

function err(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.expose = status < 500;
  e.code = code;
  return e;
}

function parseContactUserId(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw err(400, 'Некорректный contactId', 'BAD_CONTACT');
  }
  return n;
}

function slimMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-MAX_MESSAGES);
}

/**
 * Сообщения, которые дописал сервер (запуск по расписанию), окно могло ещё не видеть:
 * такие не теряются при сохранении из окна. Увиденные (пришли обратно) — обычные, их можно удалить правкой.
 */
function mergeServerMessages(stored, incoming) {
  const list = Array.isArray(incoming) ? incoming : [];
  const ids = new Set(list.map((m) => m?.id).filter(Boolean));
  const unseen = (Array.isArray(stored) ? stored : []).filter((m) => m?.synced === false && m.id && !ids.has(m.id));
  return [...list.map((m) => (m?.synced === false ? { ...m, synced: true } : m)), ...unseen];
}

function rowToPublic(row) {
  return {
    id: row.id,
    title: row.title || '',
    skillId: row.skill_id || '',
    planMode: Boolean(row.plan_mode),
    leadModel: row.lead_model || '',
    messages: Array.isArray(row.messages) ? row.messages : [],
    archived: Boolean(row.archived_at),
    createdAt: row.created_at ? new Date(row.created_at).getTime() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
    contactUserId: row.contact_user_id == null ? null : Number(row.contact_user_id),
    ownerUserId: Number(row.owner_user_id),
  };
}

async function assertContactExists(contactUserId) {
  if (contactUserId == null) return;
  const { rows } = await db.getQuery()(
    'SELECT id FROM users WHERE id = $1 LIMIT 1',
    [contactUserId]
  );
  if (!rows[0]) throw err(404, 'Контакт не найден', 'CONTACT_NOT_FOUND');
}

async function listSessions({ ownerUserId, contactUserId }) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) {
    throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  }
  const contact = parseContactUserId(contactUserId);
  if (contact != null) await assertContactExists(contact);
  await ensureLiveSession({ ownerUserId: me, contactUserId: contact });
  const { rows } = await db.getQuery()(
    `SELECT id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at, archived_at
     FROM media_agent_sessions
     WHERE owner_user_id = $1
       AND deleted_at IS NULL
       AND ($2::int IS NULL OR contact_user_id = $2)
     ORDER BY (archived_at IS NULL) DESC, updated_at DESC
     LIMIT $3`,
    [me, contact, MAX_SESSIONS]
  );
  return rows.map(rowToPublic);
}

function canTouch(row, { ownerUserId } = {}) {
  return canTouchSession(row, ownerUserId);
}

async function getSession(id) {
  const { rows } = await db.getQuery()(
    `SELECT id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at, archived_at
     FROM media_agent_sessions WHERE id = $1 LIMIT 1`,
    [String(id || '')]
  );
  return rows[0] || null;
}

async function findLiveSession(ownerUserId) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const { rows } = await db.getQuery()(
    `SELECT id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at
     FROM media_agent_sessions
     WHERE owner_user_id = $1 AND archived_at IS NULL AND deleted_at IS NULL
     ORDER BY updated_at DESC
     LIMIT 1`,
    [me]
  );
  return rows[0] || null;
}

async function withServerId(row, seen = 0) {
  if (!row) return null;
  if (isServerSessionId(row.id)) return row;
  if (seen > 2) throw err(500, 'Не удалось открыть беседу', 'SESSION_CREATE');
  const nextId = crypto.randomUUID();
  const { rows } = await db.getQuery()(
    `UPDATE media_agent_sessions
     SET id = $2
     WHERE id = $1 AND archived_at IS NULL
     RETURNING id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at`,
    [row.id, nextId]
  );
  if (rows[0]) return rows[0];
  const again = await findLiveSession(row.owner_user_id);
  if (!again || again.id === row.id) {
    throw err(500, 'Не удалось открыть беседу', 'SESSION_CREATE');
  }
  return withServerId(again, seen + 1);
}

async function ensureLiveSession({ ownerUserId, contactUserId } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const existing = await findLiveSession(me);
  if (existing) return rowToPublic(await withServerId(existing));
  const contact = contactUserId == null ? null : parseContactUserId(contactUserId);
  if (contact != null) await assertContactExists(contact);
  const id = crypto.randomUUID();
  try {
    const { rows } = await db.getQuery()(
      `INSERT INTO media_agent_sessions (
           id, owner_user_id, contact_user_id, title, skill_id, messages, updated_at
       ) VALUES ($1, $2, $3, '', '', '[]'::jsonb, NOW())
       RETURNING id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at`,
      [id, me, contact]
    );
    if (rows[0]) return rowToPublic(rows[0]);
  } catch (error) {
    if (error.code !== '23505') throw error;
  }
  const again = await findLiveSession(me);
  if (!again) throw err(500, 'Не удалось открыть беседу', 'SESSION_CREATE');
  return rowToPublic(await withServerId(again));
}

async function upsertSession({
  id,
  ownerUserId,
  contactUserId,
  title,
  skillId,
  messages,
}) {
  const rawId = String(id || '').trim();
  const contact = parseContactUserId(contactUserId);
  await assertContactExists(contact);

  let sessionId = rawId;
  if (!isServerSessionId(sessionId)) {
    const live = await ensureLiveSession({ ownerUserId, contactUserId: contact });
    sessionId = live.id;
  }

  const existing = await getSession(sessionId);
  if (existing && !canTouch(existing, { ownerUserId })) {
    throw err(404, 'Сессия не найдена', 'NOT_FOUND');
  }
  if (existing && contact != null && existing.contact_user_id != null
    && Number(existing.contact_user_id) !== contact) {
    throw err(409, 'Сессия принадлежит другому контакту', 'CONTACT_MISMATCH');
  }
  if (existing && contact == null && existing.contact_user_id != null) {
    throw err(409, 'Сессия привязана к контакту', 'CONTACT_MISMATCH');
  }

  const msgs = slimMessages(mergeServerMessages(existing?.messages, messages));
  if (!msgs.length) {
    throw err(400, 'Пустую сессию не сохраняем', 'EMPTY');
  }

  const safeTitle = String(title || '').slice(0, 200);
  const safeSkill = String(skillId || '').slice(0, 120);

  const { rows } = await db.getQuery()(
    `INSERT INTO media_agent_sessions (
       id, owner_user_id, contact_user_id, title, skill_id, messages, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       skill_id = EXCLUDED.skill_id,
       messages = EXCLUDED.messages,
       updated_at = NOW()
     RETURNING id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at`,
    [
      sessionId,
      existing ? existing.owner_user_id : ownerUserId,
      existing ? existing.contact_user_id : contact,
      safeTitle,
      safeSkill,
      JSON.stringify(msgs),
    ]
  );
  return rowToPublic(rows[0]);
}

/** «Сначала план» и модель ведущего — сохраняются и у пустой беседы. */
async function updateSettings({ id, ownerUserId, planMode, leadModel } = {}) {
  const existing = await getSession(id);
  if (!existing || !canTouch(existing, { ownerUserId })) {
    throw err(404, 'Сессия не найдена', 'NOT_FOUND');
  }
  const model = leadModel === undefined ? existing.lead_model : (String(leadModel || '').trim().slice(0, 200) || null);
  const plan = planMode === undefined ? Boolean(existing.plan_mode) : Boolean(planMode);
  const { rows } = await db.getQuery()(
    `UPDATE media_agent_sessions SET plan_mode = $2, lead_model = $3
     WHERE id = $1
     RETURNING id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at, archived_at`,
    [existing.id, plan, model]
  );
  return rowToPublic(rows[0]);
}

async function bindOpenCardsToSession(ownerUserId, sessionId) {
  const me = sessionIdOf(ownerUserId);
  if (me == null || !isServerSessionId(sessionId)) return;
  await db.getQuery()(
    `UPDATE orchestrator_jobs
     SET payload = jsonb_set(
           COALESCE(payload, '{}'::jsonb),
           '{plan,session_id}',
           to_jsonb($2::text),
           true
         ),
         updated_at = NOW()
     WHERE owner_user_id = $1
       AND status = 'waiting_human'
       AND COALESCE(payload->'plan'->>'session_id', '') = ''
       AND payload->'cursor'->>'phase' = 'card_brief'`,
    [me, String(sessionId)]
  );
}

async function startFreshSession({ ownerUserId, contactUserId } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const contact = contactUserId == null ? null : parseContactUserId(contactUserId);
  const existing = await findLiveSession(me);
  const messages = Array.isArray(existing?.messages) ? existing.messages : [];
  if (!existing || !messages.length) {
    return ensureLiveSession({ ownerUserId: me, contactUserId: contact });
  }
  await bindOpenCardsToSession(me, existing.id);
  await db.getQuery()(
    'UPDATE media_agent_sessions SET archived_at = NOW(), updated_at = NOW() WHERE id = $1',
    [existing.id]
  );
  return ensureLiveSession({ ownerUserId: me, contactUserId: contact ?? existing.contact_user_id });
}

async function resumeSession({ id, ownerUserId }) {
  const existing = await getSession(id);
  if (!existing || !canTouch(existing, { ownerUserId })) {
    throw err(404, 'Сессия не найдена', 'NOT_FOUND');
  }
  if (!existing.archived_at) return rowToPublic(existing);
  const me = sessionIdOf(ownerUserId);
  const live = await findLiveSession(me);
  if (live && live.id !== existing.id) {
    const liveMessages = Array.isArray(live.messages) ? live.messages : [];
    if (liveMessages.length) await bindOpenCardsToSession(me, live.id);
    await db.getQuery()(
      'UPDATE media_agent_sessions SET archived_at = NOW(), updated_at = NOW() WHERE id = $1 AND archived_at IS NULL',
      [live.id]
    );
  }
  const { rows } = await db.getQuery()(
    `UPDATE media_agent_sessions
     SET archived_at = NULL, updated_at = NOW()
     WHERE id = $1
     RETURNING id, owner_user_id, contact_user_id, title, skill_id, plan_mode, lead_model, messages, created_at, updated_at, archived_at`,
    [existing.id]
  );
  if (!rows[0]) throw err(500, 'Не удалось открыть беседу', 'SESSION_CREATE');
  return rowToPublic(rows[0]);
}

async function deleteSession({ id, ownerUserId }) {
  const existing = await getSession(id);
  if (!existing) return { deleted: false };
  if (!canTouch(existing, { ownerUserId })) {
    throw err(404, 'Сессия не найдена', 'NOT_FOUND');
  }
  await db.getQuery()(
    `UPDATE media_agent_sessions
     SET archived_at = COALESCE(archived_at, NOW()),
         deleted_at = NOW(),
         updated_at = NOW()
     WHERE id = $1`,
    [String(id)]
  );
  const next = await ensureLiveSession({
    ownerUserId,
    contactUserId: existing.contact_user_id,
  });
  return { deleted: true, session: next };
}

const SEARCH_LIMIT = 20;
const SEARCH_WORDS = 5;
const SNIPPETS = 3;
const SNIPPET_PAD = 70;
const READ_PAGE = 20;
const READ_CHARS = 2000;

function searchWords(query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter((word) => word.length >= 2);
  return [...new Set(words)].slice(0, SEARCH_WORDS);
}

function likeParam(word) {
  return `%${word.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** Сообщения переписки с текстом — номера в поиске и чтении считаются по этому списку. */
function chatMessages(row) {
  return (Array.isArray(row?.messages) ? row.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim());
}

function snippetOf(text, words) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  const hits = words.map((word) => lower.indexOf(word)).filter((at) => at >= 0);
  if (!hits.length) return null;
  const at = Math.min(...hits);
  const start = Math.max(0, at - SNIPPET_PAD);
  const end = Math.min(flat.length, at + SNIPPET_PAD * 2);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** Поиск по словам в своих чатах (архив и чаты по контактам тоже, удалённые — нет): все слова должны встретиться. */
async function searchSessions({ ownerUserId, query, excludeId = null, limit = SEARCH_LIMIT } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const words = searchWords(query);
  if (!words.length) return [];
  const params = [me, excludeId ? String(excludeId) : null, Math.min(SEARCH_LIMIT, Math.max(1, Number(limit) || SEARCH_LIMIT))];
  const conditions = words.map((word) => {
    params.push(likeParam(word));
    const n = `$${params.length}`;
    return `(s.title ILIKE ${n} OR EXISTS (SELECT 1 FROM jsonb_array_elements(s.messages) m WHERE m->>'text' ILIKE ${n}))`;
  });
  const { rows } = await db.getQuery()(
    `SELECT s.id, s.title, s.contact_user_id, s.messages, s.updated_at, s.archived_at
     FROM media_agent_sessions s
     WHERE s.owner_user_id = $1
       AND s.deleted_at IS NULL
       AND ($2::text IS NULL OR s.id <> $2)
       AND jsonb_typeof(s.messages) = 'array'
       AND ${conditions.join(' AND ')}
     ORDER BY s.updated_at DESC
     LIMIT $3`,
    params
  );
  return rows.map((row) => {
    const messages = chatMessages(row);
    const snippets = [];
    messages.forEach((m, index) => {
      const text = snippets.length < SNIPPETS ? snippetOf(m.text, words) : null;
      if (text) snippets.push({ index, role: m.role, text });
    });
    return {
      id: row.id,
      title: row.title || '',
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
      archived: Boolean(row.archived_at),
      contactUserId: row.contact_user_id == null ? null : Number(row.contact_user_id),
      messages: messages.length,
      snippets,
    };
  });
}

/** Свои недавние чаты с перепиской — для подсказки @ без запроса. */
async function recentSessions({ ownerUserId, limit = 5, excludeId = null } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const { rows } = await db.getQuery()(
    `SELECT id, title, updated_at, archived_at
     FROM media_agent_sessions
     WHERE owner_user_id = $1 AND deleted_at IS NULL
       AND ($2::text IS NULL OR id <> $2)
       AND jsonb_typeof(messages) = 'array' AND jsonb_array_length(messages) > 0
     ORDER BY updated_at DESC
     LIMIT $3`,
    [me, excludeId ? String(excludeId) : null, Math.min(SEARCH_LIMIT, Math.max(1, Number(limit) || 5))]
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title || '',
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
    archived: Boolean(row.archived_at),
  }));
}

/** Переписка своего чата по страницам: только роль и текст. */
async function readSessionText({ ownerUserId, id, offset = 0, limit = READ_PAGE } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  if (!isServerSessionId(id)) throw err(404, 'Чат не найден', 'NOT_FOUND');
  const { rows } = await db.getQuery()(
    `SELECT id, title, messages, created_at, updated_at, archived_at
     FROM media_agent_sessions
     WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL
     LIMIT 1`,
    [String(id), me]
  );
  if (!rows[0]) throw err(404, 'Чат не найден', 'NOT_FOUND');
  const messages = chatMessages(rows[0]);
  const from = Math.max(0, Number(offset) || 0);
  const size = Math.min(READ_PAGE, Math.max(1, Number(limit) || READ_PAGE));
  return {
    id: rows[0].id,
    title: rows[0].title || '',
    updatedAt: rows[0].updated_at ? new Date(rows[0].updated_at).getTime() : null,
    archived: Boolean(rows[0].archived_at),
    total: messages.length,
    offset: from,
    messages: messages.slice(from, from + size).map((m, i) => ({
      index: from + i,
      role: m.role,
      text: m.text.length > READ_CHARS ? `${m.text.slice(0, READ_CHARS)}…` : m.text,
    })),
  };
}

/** Отдельный чат для задачи по расписанию: сразу в архиве, чтобы не занимать «живую» беседу. */
async function createTaskSession({ ownerUserId, title } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null) throw err(400, 'Нужен владелец беседы', 'OWNER_REQUIRED');
  const { rows } = await db.getQuery()(
    `INSERT INTO media_agent_sessions (id, owner_user_id, contact_user_id, title, skill_id, messages, updated_at, archived_at)
     VALUES ($1, $2, NULL, $3, '', '[]'::jsonb, NOW(), NOW())
     RETURNING id`,
    [crypto.randomUUID(), me, String(title || '').slice(0, 200)]
  );
  return rows[0].id;
}

/** Свой не удалённый чат или null. */
async function getOwnedSession({ ownerUserId, id } = {}) {
  const me = sessionIdOf(ownerUserId);
  if (me == null || !isServerSessionId(id)) return null;
  const { rows } = await db.getQuery()(
    `SELECT id, title, messages, archived_at FROM media_agent_sessions
     WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL LIMIT 1`,
    [String(id), me]
  );
  return rows[0] || null;
}

/** Дописать сообщения сервером (помечены synced: false до сохранения из окна). */
async function appendServerMessages({ ownerUserId, id, messages = [] } = {}) {
  const row = await getOwnedSession({ ownerUserId, id });
  if (!row) throw err(404, 'Чат не найден', 'NOT_FOUND');
  const next = slimMessages([
    ...(Array.isArray(row.messages) ? row.messages : []),
    ...messages.map((m) => ({ ...m, synced: false })),
  ]);
  await db.getQuery()('UPDATE media_agent_sessions SET messages = $2::jsonb, updated_at = NOW() WHERE id = $1', [row.id, JSON.stringify(next)]);
  return next;
}

/** Обновить сообщение ответа ведущего по номеру задачи (итог запуска по расписанию). */
async function patchServerMessage({ ownerUserId, id, leadJobId, patch = {} } = {}) {
  const row = await getOwnedSession({ ownerUserId, id });
  if (!row) return null;
  const list = Array.isArray(row.messages) ? row.messages : [];
  if (!list.some((m) => m?.leadJobId === leadJobId)) return list;
  const next = list.map((m) => (m?.leadJobId === leadJobId ? { ...m, ...patch } : m));
  await db.getQuery()('UPDATE media_agent_sessions SET messages = $2::jsonb, updated_at = NOW() WHERE id = $1', [row.id, JSON.stringify(next)]);
  return next;
}

module.exports = {
  listSessions,
  createTaskSession,
  getOwnedSession,
  appendServerMessages,
  patchServerMessage,
  mergeServerMessages,
  chatMessages,
  searchSessions,
  recentSessions,
  readSessionText,
  upsertSession,
  updateSettings,
  deleteSession,
  ensureLiveSession,
  startFreshSession,
  resumeSession,
  isServerSessionId,
  parseContactUserId,
  assertContactExists,
  canTouch,
};
