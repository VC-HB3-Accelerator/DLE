/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * CRM-события календаря: только owner_user_id = текущий пользователь.
 */

const db = require('../db');
const accessResolver = require('./accessResolverService');

const UPCOMING_STATUSES = ['pending_confirm', 'scheduled', 'live'];
const TITLE_MAX = 200;
const DESC_MAX = 2000;

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return err;
}

function parseOwnerId(ownerId) {
  const id = Number(ownerId);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError('Нужна авторизация', 401);
  }
  return id;
}

function parseContactId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError('Некорректный контакт');
  }
  return id;
}

function parseRange(fromRaw, toRaw) {
  const from = new Date(fromRaw);
  const to = new Date(toRaw);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw httpError('Нужен диапазон from/to');
  }
  if (to.getTime() <= from.getTime()) {
    throw httpError('Диапазон from/to некорректен');
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

function parseStartsAt(raw) {
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) {
    throw httpError('Некорректное время события');
  }
  return dt.toISOString();
}

function mapEvent(row) {
  return {
    id: row.id,
    owner_user_id: row.owner_user_id,
    contact_user_id: row.contact_user_id,
    title: row.title,
    description: row.description || '',
    starts_at: row.starts_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function assertContactExists(contactUserId) {
  const { rows } = await db.getQuery()(
    'SELECT id FROM users WHERE id = $1 LIMIT 1',
    [contactUserId]
  );
  if (!rows[0]) {
    throw httpError('Контакт не найден', 404);
  }
}

async function listEvents(ownerId, { from, to, contactId } = {}) {
  const owner = parseOwnerId(ownerId);
  const range = parseRange(from, to);
  const params = [owner, range.from, range.to];
  let sql = `
    SELECT id, owner_user_id, contact_user_id, title, description, starts_at, created_at, updated_at
    FROM crm_calendar_events
    WHERE owner_user_id = $1
      AND starts_at >= $2::timestamptz
      AND starts_at < $3::timestamptz
  `;
  if (contactId != null && contactId !== '') {
    const cid = parseContactId(contactId);
    params.push(cid);
    sql += ` AND contact_user_id = $4`;
  }
  sql += ' ORDER BY starts_at ASC, id ASC';
  const { rows } = await db.getQuery()(sql, params);
  return rows.map(mapEvent);
}

async function getEvent(ownerId, eventId) {
  const owner = parseOwnerId(ownerId);
  const id = Number(eventId);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError('Некорректный id события');
  }
  const { rows } = await db.getQuery()(
    `SELECT id, owner_user_id, contact_user_id, title, description, starts_at, created_at, updated_at
     FROM crm_calendar_events
     WHERE id = $1 AND owner_user_id = $2
     LIMIT 1`,
    [id, owner]
  );
  if (!rows[0]) {
    throw httpError('Событие не найдено', 404);
  }
  return mapEvent(rows[0]);
}

async function createEvent(ownerId, payload = {}) {
  const owner = parseOwnerId(ownerId);
  const contactUserId = parseContactId(payload.contact_user_id);
  if (contactUserId === owner) {
    throw httpError('Событие нельзя создать на свой контакт');
  }
  const title = String(payload.title || '').trim();
  if (!title) throw httpError('Нужно название');
  if (title.length > TITLE_MAX) throw httpError('Название слишком длинное');
  const description = String(payload.description || '').trim().slice(0, DESC_MAX);
  const startsAt = parseStartsAt(payload.starts_at);
  await assertContactExists(contactUserId);
  const access = await accessResolver.resolveAccess(owner);
  const allowed = await accessResolver.canViewContact(access, contactUserId, owner);
  if (!allowed) {
    throw httpError('Нет доступа к контакту', 403);
  }
  const { rows } = await db.getQuery()(
    `INSERT INTO crm_calendar_events (owner_user_id, contact_user_id, title, description, starts_at)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     RETURNING id, owner_user_id, contact_user_id, title, description, starts_at, created_at, updated_at`,
    [owner, contactUserId, title, description, startsAt]
  );
  return mapEvent(rows[0]);
}

async function updateEvent(ownerId, eventId, payload = {}) {
  const current = await getEvent(ownerId, eventId);
  let title = current.title;
  let description = current.description;
  let startsAt = current.starts_at;
  if (payload.title !== undefined) {
    title = String(payload.title || '').trim();
    if (!title) throw httpError('Нужно название');
    if (title.length > TITLE_MAX) throw httpError('Название слишком длинное');
  }
  if (payload.description !== undefined) {
    description = String(payload.description || '').trim().slice(0, DESC_MAX);
  }
  if (payload.starts_at !== undefined) {
    startsAt = parseStartsAt(payload.starts_at);
  }
  const { rows } = await db.getQuery()(
    `UPDATE crm_calendar_events
     SET title = $3, description = $4, starts_at = $5::timestamptz, updated_at = NOW()
     WHERE id = $1 AND owner_user_id = $2
     RETURNING id, owner_user_id, contact_user_id, title, description, starts_at, created_at, updated_at`,
    [current.id, current.owner_user_id, title, description, startsAt]
  );
  return mapEvent(rows[0]);
}

async function deleteEvent(ownerId, eventId) {
  const current = await getEvent(ownerId, eventId);
  await db.getQuery()(
    'DELETE FROM crm_calendar_events WHERE id = $1 AND owner_user_id = $2',
    [current.id, current.owner_user_id]
  );
  return { ok: true, id: current.id };
}

/**
 * Контакты с ближайшим в диапазоне временем (CRM-событие или конференция).
 * Один контакт — одна строка, сортировка по starts_at ASC.
 */
async function listAgendaContacts(ownerId, { from, to } = {}) {
  const owner = parseOwnerId(ownerId);
  const range = parseRange(from, to);
  const { rows } = await db.getQuery()(
    `WITH raw AS (
       SELECT e.contact_user_id, e.starts_at, 'crm'::text AS kind
       FROM crm_calendar_events e
       WHERE e.owner_user_id = $1
         AND e.starts_at >= $2::timestamptz
         AND e.starts_at < $3::timestamptz
         AND e.contact_user_id <> $1
       UNION ALL
       SELECT s.contact_user_id, s.scheduled_at, 'conference'::text
       FROM conference_sessions s
       WHERE s.scheduled_at >= $2::timestamptz
         AND s.scheduled_at < $3::timestamptz
         AND s.status = ANY($4::text[])
         AND s.contact_user_id IS NOT NULL
         AND s.contact_user_id <> $1
         AND (
           s.created_by = $1
           OR EXISTS (
             SELECT 1 FROM conference_participants p
             WHERE p.conference_id = s.id AND p.user_id = $1
           )
         )
       UNION ALL
       SELECT s.created_by, s.scheduled_at, 'conference'::text
       FROM conference_sessions s
       WHERE s.scheduled_at >= $2::timestamptz
         AND s.scheduled_at < $3::timestamptz
         AND s.status = ANY($4::text[])
         AND s.created_by IS NOT NULL
         AND s.created_by <> $1
         AND (
           s.contact_user_id = $1
           OR EXISTS (
             SELECT 1 FROM conference_participants p
             WHERE p.conference_id = s.id AND p.user_id = $1
           )
         )
       UNION ALL
       SELECT p.user_id, s.scheduled_at, 'conference'::text
       FROM conference_sessions s
       JOIN conference_participants p ON p.conference_id = s.id
       WHERE s.scheduled_at >= $2::timestamptz
         AND s.scheduled_at < $3::timestamptz
         AND s.status = ANY($4::text[])
         AND p.user_id <> $1
         AND (
           s.created_by = $1
           OR EXISTS (
             SELECT 1 FROM conference_participants me
             WHERE me.conference_id = s.id AND me.user_id = $1
           )
         )
     ),
     nearest AS (
       SELECT DISTINCT ON (contact_user_id)
         contact_user_id, starts_at, kind
       FROM raw
       WHERE contact_user_id IS NOT NULL
       ORDER BY contact_user_id, starts_at ASC, kind ASC
     )
     SELECT contact_user_id, starts_at, kind
     FROM nearest
     ORDER BY starts_at ASC, contact_user_id ASC`,
    [owner, range.from, range.to, UPCOMING_STATUSES]
  );
  return rows.map((row) => ({
    contact_user_id: Number(row.contact_user_id),
    starts_at: row.starts_at,
    kind: row.kind === 'crm' ? 'crm' : 'conference',
  }));
}

/**
 * Плоский список ближайших CRM-событий и конференций для in-app напоминаний.
 */
async function listUpcomingReminders(ownerId, { from, to } = {}) {
  const owner = parseOwnerId(ownerId);
  const range = parseRange(from, to);
  const { rows } = await db.getQuery()(
    `SELECT
       e.id,
       'crm'::text AS kind,
       e.title,
       e.starts_at,
       e.contact_user_id,
       NULL::integer AS session_id
     FROM crm_calendar_events e
     WHERE e.owner_user_id = $1
       AND e.starts_at >= $2::timestamptz
       AND e.starts_at < $3::timestamptz
     UNION ALL
     SELECT
       s.id,
       'conference'::text AS kind,
       COALESCE(NULLIF(TRIM(s.title), ''), '') AS title,
       s.scheduled_at AS starts_at,
       s.contact_user_id,
       s.id AS session_id
     FROM conference_sessions s
     WHERE s.scheduled_at >= $2::timestamptz
       AND s.scheduled_at < $3::timestamptz
       AND s.status = ANY($4::text[])
       AND (
         s.created_by = $1
         OR EXISTS (
           SELECT 1 FROM conference_participants p
           WHERE p.conference_id = s.id AND p.user_id = $1
         )
       )
     ORDER BY starts_at ASC, kind ASC, id ASC`,
    [owner, range.from, range.to, UPCOMING_STATUSES]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind === 'crm' ? 'crm' : 'conference',
    title: row.title || '',
    starts_at: row.starts_at,
    contact_user_id: row.contact_user_id != null ? Number(row.contact_user_id) : null,
    session_id: row.session_id != null ? Number(row.session_id) : null,
  }));
}

module.exports = {
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  deleteEvent,
  listAgendaContacts,
  listUpcomingReminders,
};
