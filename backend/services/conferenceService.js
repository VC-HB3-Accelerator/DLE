/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Сессии ИИ-конференции (настройки + участники).
 */

const db = require('../db');
const path = require('path');
const { getPool } = db;

function loadSpeechLanguages() {
  const candidates = [
    path.join(__dirname, '../../shared/conferenceSpeechLanguages.js'),
    path.join(__dirname, '../shared/conferenceSpeechLanguages.js')
  ];
  for (const file of candidates) {
    try {
      // eslint-disable-next-line global-require
      return require(file);
    } catch (_) {
      /* next */
    }
  }
  throw new Error('conferenceSpeechLanguages module not found');
}

const {
  normalizeConferenceSpeechLanguage
} = loadSpeechLanguages();

const STATUSES = new Set(['draft', 'pending_confirm', 'scheduled', 'live', 'ended', 'cancelled']);
/** Блокируют слот в календаре / overlap */
const OCCUPY_STATUSES = ['draft', 'pending_confirm', 'scheduled', 'live'];
/** Inbox «Личные звонки» */
const UPCOMING_STATUSES = ['pending_confirm', 'scheduled', 'live'];
/** Можно start/join (не pending_confirm — TZ_CALL_PEER_CONFIRM) */
const STARTABLE_STATUSES = ['draft', 'scheduled', 'live'];

function getEncryptionKey() {
  const encryptionUtils = require('../utils/encryptionUtils');
  return encryptionUtils.getEncryptionKey();
}

function parseContactUserId(raw) {
  if (typeof raw === 'string' && raw.startsWith('guest_')) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function normalizeLanguage(value, fallback = 'ru') {
  return normalizeConferenceSpeechLanguage(value, fallback);
}

function mapSessionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    contact_user_id: row.contact_user_id,
    created_by: row.created_by,
    title: row.title || null,
    notes: row.notes || null,
    presentation_outline: row.presentation_outline || null,
    scheduled_at: row.scheduled_at || null,
    notify_telegram: Boolean(row.notify_telegram),
    notify_email: Boolean(row.notify_email),
    guest_language: row.guest_language || 'ru',
    host_language: row.host_language || 'ru',
    agent_voice: row.agent_voice || null,
    interpretation_enabled: row.interpretation_enabled !== false,
    status: row.status,
    room_id: row.room_id || null,
    started_at: row.started_at || null,
    ended_at: row.ended_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    analytics: row.analytics_json || null,
    is_multi: Boolean(row.is_multi),
    contact: row.contact_email || row.contact_name
      ? {
          id: row.contact_user_id,
          name: row.contact_name || null,
          email: row.contact_email || null,
          telegram: row.contact_telegram || null
        }
      : undefined
  };
}

/** Максимум участников с role=participant (без host). */
const MAX_PARTICIPANTS = 3;

async function getScheduleSlotMinutes() {
  const settingsService = require('./voiceCallSettingsService');
  const settings = await settingsService.getSettings();
  const minutes = Number(settings.booking_slot_minutes) || 30;
  return Math.min(Math.max(minutes, 10), 180);
}

function formatMoscowDateTime(value) {
  return new Date(value).toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
  });
}

async function getSessionStartWindow(session, { now = new Date(), slotMinutes = null } = {}) {
  if (!session?.scheduled_at) {
    return { canStart: true, scheduled: false };
  }
  const start = new Date(session.scheduled_at);
  if (Number.isNaN(start.getTime())) {
    return { canStart: true, scheduled: false };
  }
  const minutes = slotMinutes || await getScheduleSlotMinutes();
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  const current = now instanceof Date ? now : new Date(now);
  const nowMs = current.getTime();
  const startMs = start.getTime();
  const endMs = end.getTime();

  if (nowMs < startMs) {
    return {
      canStart: false,
      scheduled: true,
      code: 'SCHEDULED_NOT_READY',
      message: `Конференция запланирована на ${formatMoscowDateTime(start)}. Подключение откроется в назначенное время.`,
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      slotMinutes: minutes,
    };
  }
  if (nowMs >= endMs) {
    return {
      canStart: false,
      scheduled: true,
      code: 'SCHEDULED_SLOT_PASSED',
      message: `Слот конференции ${formatMoscowDateTime(start)} уже прошёл.`,
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      slotMinutes: minutes,
    };
  }
  return {
    canStart: true,
    scheduled: true,
    code: 'SCHEDULED_IN_WINDOW',
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    slotMinutes: minutes,
  };
}

async function assertSessionStartWindow(session) {
  if (!session || session.status === 'live' || !session.scheduled_at) return null;
  const window = await getSessionStartWindow(session);
  if (window.canStart) return window;
  const err = new Error(window.message || 'Конференция недоступна для подключения в это время');
  err.status = 400;
  err.expose = true;
  err.code = window.code || 'SCHEDULED_NOT_READY';
  err.startAt = window.startAt;
  err.endAt = window.endAt;
  throw err;
}

async function canStartSessionNow(session) {
  if (!session) return false;
  if (session.status === 'live') return true;
  if (!STARTABLE_STATUSES.includes(session.status)) return false;
  if (!session.scheduled_at) return true;
  const window = await getSessionStartWindow(session);
  return Boolean(window.canStart);
}

async function lockScheduleParticipants(client, userIds) {
  const ids = [...new Set((userIds || [])
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))]
    .sort((a, b) => a - b);
  for (const id of ids) {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [`conference-user:${id}`]
    );
  }
  return ids;
}

async function assertNoParticipantOverlap(
  client,
  userIds,
  scheduledAt,
  { excludeConferenceId = null, slotMinutes = null } = {}
) {
  if (!scheduledAt) return;
  const ids = await lockScheduleParticipants(client, userIds);
  if (!ids.length) return;
  const start = new Date(scheduledAt);
  if (Number.isNaN(start.getTime())) {
    const err = new Error('Некорректная дата конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const minutes = slotMinutes || await getScheduleSlotMinutes();
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  const { rows } = await client.query(
    `SELECT s.id
     FROM conference_sessions s
     WHERE s.status = ANY($6::text[])
       AND s.scheduled_at IS NOT NULL
       AND ($4::int IS NULL OR s.id <> $4)
       AND s.scheduled_at < $3::timestamptz
       AND s.scheduled_at + ($5::text || ' minutes')::interval > $2::timestamptz
       AND (
         s.created_by = ANY($1::int[])
         OR s.contact_user_id = ANY($1::int[])
         OR EXISTS (
           SELECT 1 FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = ANY($1::int[])
         )
       )
     LIMIT 1
     FOR UPDATE`,
    [ids, start.toISOString(), end.toISOString(), excludeConferenceId, String(minutes), OCCUPY_STATUSES]
  );
  if (rows.length) {
    const err = new Error('У одного из участников уже есть конференция в это время');
    err.status = 409;
    err.expose = true;
    err.code = 'SLOT_OVERLAP';
    throw err;
  }
}

async function assertRegisteredUser(userId) {
  const id = parseContactUserId(userId);
  if (!id) {
    const err = new Error('Конференция доступна только зарегистрированным пользователям');
    err.status = 403;
    err.expose = true;
    err.code = 'GUEST_NOT_ALLOWED';
    throw err;
  }

  const { rows } = await db.getQuery()('SELECT id FROM users WHERE id = $1', [id]);
  if (!rows.length) {
    const err = new Error('Пользователь не найден');
    err.status = 404;
    err.expose = true;
    err.code = 'USER_NOT_FOUND';
    throw err;
  }
  return id;
}

async function getContactIdentities(userId) {
  const encryptionKey = getEncryptionKey();
  const userResult = await db.getQuery()(
    `SELECT
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
            ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
            ELSE decrypt_text(last_name_encrypted, $2) END AS last_name
     FROM users WHERE id = $1`,
    [userId, encryptionKey]
  );
  const user = userResult.rows[0] || {};
  const identities = await db.getQuery()(
    `SELECT
       decrypt_text(provider_encrypted, $2) AS provider,
       decrypt_text(provider_id_encrypted, $2) AS provider_id
     FROM user_identities WHERE user_id = $1`,
    [userId, encryptionKey]
  );

  const identityMap = {};
  for (const row of identities.rows) {
    if (row.provider && row.provider_id) {
      identityMap[row.provider] = row.provider_id;
    }
  }

  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
  return {
    name,
    email: identityMap.email || null,
    telegram: identityMap.telegram || null,
    wallet: identityMap.wallet || null
  };
}

async function fetchSessionById(conferenceId) {
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline
     FROM conference_sessions s
     WHERE s.id = $1`,
    [conferenceId, encryptionKey]
  );
  return mapSessionRow(rows[0] || null);
}

async function listSessionsForContact(contactUserId, { limit = 20 } = {}) {
  const userId = await assertRegisteredUser(contactUserId);
  const encryptionKey = getEncryptionKey();
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 200);

  // Личный календарь: сессии, где пользователь — основной контакт, host или участник.
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline
     FROM conference_sessions s
     WHERE (
         s.contact_user_id = $1
         OR s.created_by = $1
         OR EXISTS (
           SELECT 1 FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = $1
         )
       )
     ORDER BY COALESCE(s.scheduled_at, s.updated_at) DESC NULLS LAST
     LIMIT $3`,
    [userId, encryptionKey, safeLimit]
  );

  return rows.map(mapSessionRow);
}

async function getEditableSessionForContact(contactUserId) {
  const userId = await assertRegisteredUser(contactUserId);
  const encryptionKey = getEncryptionKey();

  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline
     FROM conference_sessions s
     WHERE s.contact_user_id = $1
       AND s.status IN ('draft', 'pending_confirm', 'scheduled')
     ORDER BY s.updated_at DESC
     LIMIT 1`,
    [userId, encryptionKey]
  );

  const session = mapSessionRow(rows[0] || null);
  const contact = await getContactIdentities(userId);
  return {
    session,
    contact,
    warnings: {
      missingEmail: !contact.email,
      missingTelegram: !contact.telegram
    }
  };
}

async function ensureParticipants(conferenceId, hostUserId, participantUserId, client = null) {
  const q = client ? client.query.bind(client) : db.getQuery();
  const hostId = Number(hostUserId);
  const participantId = Number(participantUserId);
  if (Number.isInteger(hostId) && hostId > 0) {
    await q(
      `INSERT INTO conference_participants (conference_id, user_id, role)
       VALUES ($1, $2, 'host')
       ON CONFLICT (conference_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [conferenceId, hostId]
    );
  }
  // Один и тот же человек не может быть и host, и participant — не затираем host.
  if (
    Number.isInteger(participantId)
    && participantId > 0
    && participantId !== hostId
  ) {
    await q(
      `INSERT INTO conference_participants (conference_id, user_id, role)
       VALUES ($1, $2, 'participant')
       ON CONFLICT (conference_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [conferenceId, participantId]
    );
  }
}

async function countParticipants(conferenceId) {
  const { rows } = await db.getQuery()(
    `SELECT COUNT(*)::int AS cnt
     FROM conference_participants
     WHERE conference_id = $1 AND role = 'participant'`,
    [conferenceId]
  );
  return rows[0]?.cnt || 0;
}

async function listParticipants(conferenceId) {
  const id = Number(conferenceId);
  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }

  const { rows } = await db.getQuery()(
    `SELECT conference_id, user_id, role, notified_via, joined_at, created_at
     FROM conference_participants
     WHERE conference_id = $1
     ORDER BY
       CASE WHEN role = 'host' THEN 0 ELSE 1 END,
       created_at ASC`,
    [id]
  );

  const participants = [];
  for (const row of rows) {
    const identity = await getContactIdentities(row.user_id);
    participants.push({
      user_id: row.user_id,
      role: row.role,
      notified_via: row.notified_via,
      joined_at: row.joined_at,
      created_at: row.created_at,
      is_primary: row.user_id === session.contact_user_id,
      name: identity.name,
      email: identity.email,
      telegram: identity.telegram
    });
  }

  return {
    session,
    participants,
    maxParticipants: MAX_PARTICIPANTS,
    participantCount: participants.filter((p) => p.role === 'participant').length
  };
}

async function addParticipant(conferenceId, userId, actorId = null) {
  const id = Number(conferenceId);
  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  if (!['draft', 'scheduled', 'live'].includes(session.status)) {
    const err = new Error('Нельзя добавить участника в завершённую конференцию');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const uid = await assertRegisteredUser(userId);
  if (uid === session.created_by) {
    const err = new Error('Редактор уже host этой конференции');
    err.status = 400;
    err.expose = true;
    err.code = 'IS_HOST';
    throw err;
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT id FROM conference_sessions WHERE id = $1 FOR UPDATE`, [id]);
    const existing = await client.query(
      `SELECT role FROM conference_participants WHERE conference_id = $1 AND user_id = $2`,
      [id, uid]
    );
    if (!existing.rows.length) {
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS cnt
         FROM conference_participants
         WHERE conference_id = $1 AND role = 'participant'`,
        [id]
      );
      if (Number(countRows[0]?.cnt || 0) >= MAX_PARTICIPANTS) {
        const err = new Error(`Максимум ${MAX_PARTICIPANTS} участников`);
        err.status = 400;
        err.expose = true;
        err.code = 'MAX_PARTICIPANTS';
        throw err;
      }
      if (session.scheduled_at) {
        await assertNoParticipantOverlap(client, [uid], session.scheduled_at, {
          excludeConferenceId: id,
        });
      }
      if (session.created_by || actorId) {
        await client.query(
          `INSERT INTO conference_participants (conference_id, user_id, role)
           VALUES ($1, $2, 'host')
           ON CONFLICT (conference_id, user_id) DO NOTHING`,
          [id, session.created_by || actorId]
        );
      }
      await client.query(
        `INSERT INTO conference_participants (conference_id, user_id, role)
         VALUES ($1, $2, 'participant')
         ON CONFLICT (conference_id, user_id) DO NOTHING`,
        [id, uid]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  } finally {
    client.release();
  }

  return listParticipants(id);
}

async function removeParticipant(conferenceId, userId) {
  const id = Number(conferenceId);
  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }

  const uid = Number(userId);
  if (uid === session.contact_user_id) {
    const err = new Error('Нельзя удалить основного участника (контакт конференции)');
    err.status = 400;
    err.expose = true;
    err.code = 'PRIMARY_REQUIRED';
    throw err;
  }
  if (uid === session.created_by) {
    const err = new Error('Нельзя удалить host');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  await db.getQuery()(
    `DELETE FROM conference_participants
     WHERE conference_id = $1 AND user_id = $2 AND role = 'participant'`,
    [id, uid]
  );

  return listParticipants(id);
}

async function buildSessionAnalytics(conferenceId) {
  const id = Number(conferenceId);
  const session = await fetchSessionById(id);
  if (!session) return null;

  const { rows: roleRows } = await db.getQuery()(
    `SELECT role, COUNT(*)::int AS cnt
     FROM conference_transcript_items
     WHERE conference_id = $1
     GROUP BY role`,
    [id]
  );
  const byRole = {};
  for (const r of roleRows) byRole[r.role] = r.cnt;

  const { rows: coachRows } = await db.getQuery()(
    `SELECT COUNT(*)::int AS cnt FROM conference_coach_rules WHERE conference_id = $1`,
    [id]
  );
  const { rows: partRows } = await db.getQuery()(
    `SELECT COUNT(*)::int AS cnt FROM conference_participants
     WHERE conference_id = $1 AND role = 'participant'`,
    [id]
  );

  const started = session.started_at ? new Date(session.started_at).getTime() : null;
  const ended = session.ended_at ? new Date(session.ended_at).getTime() : Date.now();
  const durationSec =
    started && ended && ended >= started ? Math.round((ended - started) / 1000) : null;

  return {
    conference_id: id,
    status: session.status,
    duration_sec: durationSec,
    participant_count: partRows[0]?.cnt || 0,
    coach_rules: coachRows[0]?.cnt || 0,
    transcript_by_role: byRole,
    started_at: session.started_at,
    ended_at: session.ended_at || null
  };
}

async function upsertSessionForContact(contactUserId, payload = {}, actorId = null) {
  const userId = await assertRegisteredUser(contactUserId);
  const encryptionKey = getEncryptionKey();

  let current = {};
  let sessionId = null;

  if (payload.create_new) {
    sessionId = null;
    current = {};
  } else if (payload.session_id) {
    const sid = Number(payload.session_id);
    const existingById = await fetchSessionById(sid);
    if (!existingById || existingById.contact_user_id !== userId) {
      const err = new Error('Конференция не найдена');
      err.status = 404;
      err.expose = true;
      throw err;
    }
    if (!['draft', 'scheduled'].includes(existingById.status)) {
      const err = new Error('Редактировать можно только черновик или запланированную конференцию');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    sessionId = sid;
    current = existingById;
  } else {
    const existing = await getEditableSessionForContact(userId);
    current = existing.session || {};
    sessionId = current.id || null;
  }

  const title = payload.title !== undefined
    ? (String(payload.title || '').trim().slice(0, 200) || null)
    : (current.title || null);
  const notes = payload.notes !== undefined
    ? String(payload.notes || '').trim().slice(0, 2000) || null
    : (current.notes || null);
  const presentationOutline = payload.presentation_outline !== undefined
    ? String(payload.presentation_outline || '').trim().slice(0, 10000) || null
    : (current.presentation_outline || null);
  const notifyTelegram = payload.notify_telegram !== undefined
    ? Boolean(payload.notify_telegram)
    : Boolean(current.notify_telegram);
  const notifyEmail = payload.notify_email !== undefined
    ? Boolean(payload.notify_email)
    : Boolean(current.notify_email);
  const guestLanguage = payload.guest_language !== undefined
    ? normalizeLanguage(payload.guest_language, current.guest_language || 'ru')
    : (current.guest_language || 'ru');
  const hostLanguage = payload.host_language !== undefined
    ? normalizeLanguage(payload.host_language, current.host_language || 'ru')
    : (current.host_language || 'ru');
  const agentVoice = payload.agent_voice !== undefined
    ? (payload.agent_voice ? String(payload.agent_voice).trim().slice(0, 64) : null)
    : (current.agent_voice || null);
  const interpretationEnabled = payload.interpretation_enabled !== undefined
    ? Boolean(payload.interpretation_enabled)
    : (current.interpretation_enabled !== false);

  let scheduledAt = current.scheduled_at || null;
  if (payload.scheduled_at !== undefined) {
    if (!payload.scheduled_at) {
      scheduledAt = null;
    } else {
      const dt = new Date(payload.scheduled_at);
      if (Number.isNaN(dt.getTime())) {
        const err = new Error('Некорректная дата конференции');
        err.status = 400;
        err.expose = true;
        throw err;
      }
      scheduledAt = dt.toISOString();
    }
  }
  const previousScheduledAt = current.scheduled_at
    ? new Date(current.scheduled_at).toISOString()
    : null;
  const scheduleEventKind = sessionId
    && previousScheduledAt
    && scheduledAt
    && previousScheduledAt !== scheduledAt
    ? 'rescheduled'
    : 'invite';

  let status = current.status || 'draft';
  if (payload.status) {
    const next = String(payload.status);
    if (!STATUSES.has(next)) {
      const err = new Error('Некорректный статус');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    status = next;
  } else if (payload.schedule === true) {
    if (!scheduledAt || new Date(scheduledAt).getTime() <= Date.now()) {
      const err = new Error('Для планирования укажите дату в будущем');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    // TZ_CALL_PEER_CONFIRM: CRM-бронь → pending_confirm; /book-call передаёт status:'scheduled'
    status = payload.peer_confirm === true ? 'pending_confirm' : 'scheduled';
  } else if (payload.create_new) {
    status = 'draft';
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const hostId = actorId || current.created_by || null;
    let involved = [hostId, userId];
    if (sessionId) {
      const { rows: participantRows } = await client.query(
        `SELECT user_id FROM conference_participants WHERE conference_id = $1`,
        [sessionId]
      );
      involved = [...involved, ...participantRows.map((row) => row.user_id)];
    }
    if (scheduledAt && OCCUPY_STATUSES.includes(status)) {
      await assertNoParticipantOverlap(client, involved, scheduledAt, {
        excludeConferenceId: sessionId,
      });
    }

    if (sessionId) {
      await client.query(
        `UPDATE conference_sessions SET
           title = $2,
           notes_encrypted = CASE WHEN $3::text IS NULL THEN NULL ELSE encrypt_text($3, $13) END,
           presentation_outline_encrypted = CASE WHEN $4::text IS NULL THEN NULL ELSE encrypt_text($4, $13) END,
           scheduled_at = $5,
           notify_telegram = $6,
           notify_email = $7,
           guest_language = $8,
           host_language = $9,
           agent_voice = $10,
           status = $11,
           interpretation_enabled = $12,
           updated_at = NOW()
         WHERE id = $1`,
        [
          sessionId,
          title,
          notes,
          presentationOutline,
          scheduledAt,
          notifyTelegram,
          notifyEmail,
          guestLanguage,
          hostLanguage,
          agentVoice,
          status,
          interpretationEnabled,
          encryptionKey
        ]
      );
    } else {
      const { rows } = await client.query(
        `INSERT INTO conference_sessions (
           contact_user_id, created_by, title,
           notes_encrypted, presentation_outline_encrypted,
           scheduled_at, notify_telegram, notify_email,
           guest_language, host_language, agent_voice,
           interpretation_enabled, status
         ) VALUES (
           $1, $2, $3,
           CASE WHEN $4::text IS NULL THEN NULL ELSE encrypt_text($4, $13) END,
           CASE WHEN $5::text IS NULL THEN NULL ELSE encrypt_text($5, $13) END,
           $6, $7, $8, $9, $10, $11, $12, $14
         )
         RETURNING id`,
        [
          userId,
          hostId,
          title,
          notes,
          presentationOutline,
          scheduledAt,
          notifyTelegram,
          notifyEmail,
          guestLanguage,
          hostLanguage,
          agentVoice,
          interpretationEnabled,
          encryptionKey,
          status
        ]
      );
      sessionId = rows[0].id;
    }

    if (hostId) {
      await ensureParticipants(sessionId, hostId, userId, client);
    } else {
      await client.query(
        `INSERT INTO conference_participants (conference_id, user_id, role)
         VALUES ($1, $2, 'participant')
         ON CONFLICT (conference_id, user_id) DO NOTHING`,
        [sessionId, userId]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  } finally {
    client.release();
  }

  const session = await fetchSessionById(sessionId);
  const contact = await getContactIdentities(userId);

  let notificationsQueued = false;
  let notificationResult = null;
  if (payload.schedule === true && (notifyEmail || notifyTelegram)) {
    try {
      const conferenceMagicLinkService = require('./conferenceMagicLinkService');
      notificationResult = await conferenceMagicLinkService.sendMagicLinkNotifications(sessionId, {
        channels: {
          email: Boolean(notifyEmail && contact.email),
          telegram: Boolean(notifyTelegram && contact.telegram)
        },
        eventKind: scheduleEventKind,
      });
      notificationsQueued = Boolean(
        notificationResult?.emailed || notificationResult?.telegramSent
      );
    } catch (e) {
      notificationResult = {
        emailed: false,
        telegramSent: false,
        emailError: e.message || String(e)
      };
    }
  } else if (payload.schedule === true) {
    try {
      notificationResult = {
        eventNotifications: await require('./chatEventNotifyService').notifyChatEvent({
          eventKey: 'call_event',
          recipientUserId: userId,
          actorUserId: session.created_by,
          conversationId: session.id,
          sourceChannel: 'web',
          redirect: '/personal-calls',
          notificationKey: `conference:${session.id}:${scheduleEventKind}:${session.scheduled_at || 'now'}:user:${userId}`,
          callLabel: scheduleEventKind === 'rescheduled' ? 'время звонка изменено' : 'звонок назначен',
          occurredAt: session.scheduled_at || new Date().toISOString(),
        }),
      };
      notificationsQueued = true;
    } catch (e) {
      notificationResult = { error: e.message || String(e) };
    }
  }

  return {
    session,
    contact,
    warnings: {
      missingEmail: notifyEmail && !contact.email,
      missingTelegram: notifyTelegram && !contact.telegram
    },
    notificationsQueued,
    notificationResult
  };
}

async function startSession(conferenceId, actorId = null) {
  const id = Number(conferenceId);
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Некорректный id конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  if (session.status === 'pending_confirm') {
    const err = new Error('Дождитесь подтверждения участником');
    err.status = 400;
    err.expose = true;
    err.code = 'PENDING_CONFIRM';
    throw err;
  }
  if (!STARTABLE_STATUSES.includes(session.status)) {
    const err = new Error('Нельзя подключиться к завершённой или отменённой конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  await assertSessionStartWindow(session);

  if (session.status !== 'live') {
    await db.getQuery()(
      `UPDATE conference_sessions
       SET status = 'live',
           started_at = COALESCE(started_at, NOW()),
           room_id = COALESCE(room_id, $2),
           updated_at = NOW()
       WHERE id = $1`,
      [id, `conference-${id}`]
    );
  } else if (!session.room_id) {
    await db.getQuery()(
      `UPDATE conference_sessions SET room_id = $2, updated_at = NOW() WHERE id = $1`,
      [id, `conference-${id}`]
    );
  }

  const hostId = session.created_by || actorId;
  if (hostId && session.contact_user_id) {
    await ensureParticipants(id, hostId, session.contact_user_id);
  }

  const updated = await fetchSessionById(id);
  const contact = await getContactIdentities(session.contact_user_id);
  return { session: updated, contact };
}

async function endSession(conferenceId, actorId = null) {
  const id = Number(conferenceId);
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Некорректный id конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  if (session.status === 'ended' || session.status === 'cancelled') {
    return { session, contact: await getContactIdentities(session.contact_user_id) };
  }

  await db.getQuery()(
    `UPDATE conference_sessions
     SET status = 'ended', ended_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [id]
  );

  if (actorId && session.created_by && session.contact_user_id) {
    await ensureParticipants(id, session.created_by, session.contact_user_id);
  }

  // ended_at уже в БД — перечитаем для duration
  let analytics = await buildSessionAnalytics(id);
  if (analytics) {
    analytics = { ...analytics, status: 'ended', ended_at: analytics.ended_at || new Date().toISOString() };
    await db.getQuery()(
      `UPDATE conference_sessions SET analytics_json = $2::jsonb WHERE id = $1`,
      [id, JSON.stringify(analytics)]
    );
  }

  try {
    require('../wsHub').broadcastConferenceInvitesUpdate();
  } catch {
    /* optional */
  }

  const updated = await fetchSessionById(id);
  const contact = await getContactIdentities(session.contact_user_id);
  return { session: updated, contact, analytics: updated.analytics || analytics };
}

async function createMultiSession(userIdsRaw, payload = {}, actorId = null) {
  const rawIds = Array.isArray(userIdsRaw) ? userIdsRaw : [];
  const unique = [];
  const seen = new Set();
  for (const raw of rawIds) {
    const id = await assertRegisteredUser(raw);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }

  if (unique.length < 2 || unique.length > MAX_PARTICIPANTS) {
    const err = new Error(`Multi-конференция: выберите от 2 до ${MAX_PARTICIPANTS} registered участников`);
    err.status = 400;
    err.expose = true;
    err.code = 'MULTI_COUNT';
    throw err;
  }

  if (actorId && unique.includes(Number(actorId))) {
    const err = new Error('Редактор (host) не должен быть в списке участников');
    err.status = 400;
    err.expose = true;
    err.code = 'HOST_IN_PARTICIPANTS';
    throw err;
  }

  const primaryId = unique[0];
  const title = payload.title !== undefined
    ? (String(payload.title || '').trim().slice(0, 200) || null)
    : `Конференция (${unique.length})`;
  const guestLanguage = normalizeLanguage(payload.guest_language, 'en');
  const hostLanguage = normalizeLanguage(payload.host_language, 'ru');
  const notifyEmail = payload.notify_email !== undefined ? Boolean(payload.notify_email) : true;
  const notifyTelegram = payload.notify_telegram !== undefined ? Boolean(payload.notify_telegram) : false;
  const interpretationEnabled = payload.interpretation_enabled !== undefined
    ? Boolean(payload.interpretation_enabled)
    : true;

  let scheduledAt = null;
  let status = 'draft';
  if (payload.scheduled_at) {
    const dt = new Date(payload.scheduled_at);
    if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
      const err = new Error('Для планирования укажите дату в будущем');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    scheduledAt = dt.toISOString();
    if (payload.schedule === false) {
      status = 'draft';
    } else if (payload.peer_confirm === true) {
      status = 'pending_confirm';
    } else {
      status = 'scheduled';
    }
  }

  const client = await getPool().connect();
  let conferenceId;
  try {
    await client.query('BEGIN');
    if (scheduledAt) {
      await assertNoParticipantOverlap(client, [actorId, ...unique], scheduledAt);
    }
    const { rows } = await client.query(
      `INSERT INTO conference_sessions (
         contact_user_id, created_by, title,
         notes_encrypted, presentation_outline_encrypted,
         scheduled_at, notify_telegram, notify_email,
         guest_language, host_language, agent_voice,
         interpretation_enabled, status, is_multi
       ) VALUES (
         $1, $2, $3,
         NULL, NULL,
         $9, $6, $7,
         $4, $5, NULL, $8, $10, true
       )
       RETURNING id`,
      [
        primaryId,
        actorId || null,
        title,
        guestLanguage,
        hostLanguage,
        notifyTelegram,
        notifyEmail,
        interpretationEnabled,
        scheduledAt,
        status
      ]
    );
    conferenceId = rows[0].id;
    if (actorId) {
      await client.query(
        `INSERT INTO conference_participants (conference_id, user_id, role)
         VALUES ($1, $2, 'host')
         ON CONFLICT (conference_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [conferenceId, actorId]
      );
    }
    for (const uid of unique) {
      await client.query(
        `INSERT INTO conference_participants (conference_id, user_id, role)
         VALUES ($1, $2, 'participant')
         ON CONFLICT (conference_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [conferenceId, uid]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  } finally {
    client.release();
  }

  const session = await fetchSessionById(conferenceId);
  const participantsData = await listParticipants(conferenceId);
  const contact = await getContactIdentities(primaryId);

  let notifications = null;
  try {
    const conferenceMagicLinkService = require('./conferenceMagicLinkService');
    notifications = await conferenceMagicLinkService.notifyMultiParticipants(conferenceId);
  } catch (e) {
    notifications = { notified: 0, error: e.message || String(e) };
  }

  return {
    session,
    ...participantsData,
    contact,
    notifications
  };
}

async function listMultiSessionsForEditor(actorId, { limit = 30 } = {}) {
  const hostId = Number(actorId);
  if (!Number.isInteger(hostId) || hostId <= 0) {
    const err = new Error('Нужна авторизация редактора');
    err.status = 401;
    err.expose = true;
    throw err;
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline,
       (
         SELECT COUNT(*)::int FROM conference_participants cp
         WHERE cp.conference_id = s.id AND cp.role = 'participant'
       ) AS participant_count
     FROM conference_sessions s
     WHERE s.is_multi = true
       AND s.created_by = $1
     ORDER BY s.updated_at DESC
     LIMIT $3`,
    [hostId, encryptionKey, safeLimit]
  );

  return rows.map((row) => ({
    ...mapSessionRow(row),
    participant_count: row.participant_count || 0
  }));
}

/**
 * Конференции, где текущий пользователь — host (created_by), включая бронь с /book-call.
 */
async function listHostedSessions(actorId, { limit = 40 } = {}) {
  const hostId = Number(actorId);
  if (!Number.isInteger(hostId) || hostId <= 0) {
    const err = new Error('Нужна авторизация');
    err.status = 401;
    err.expose = true;
    throw err;
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline
     FROM conference_sessions s
     WHERE s.created_by = $1
       AND s.status = ANY($3::text[])
     ORDER BY COALESCE(s.scheduled_at, s.updated_at) ASC
     LIMIT $4`,
    [hostId, encryptionKey, OCCUPY_STATUSES, safeLimit]
  );

  const sessions = [];
  for (const row of rows) {
    const mapped = mapSessionRow(row);
    let contact = null;
    try {
      contact = await getContactIdentities(mapped.contact_user_id);
    } catch (_) {
      contact = null;
    }
    sessions.push({
      ...mapped,
      contact: contact
        ? {
            id: mapped.contact_user_id,
            name: contact.name,
            email: contact.email,
            telegram: contact.telegram
          }
        : undefined
    });
  }
  return sessions;
}

async function updateSessionById(conferenceId, payload = {}, actorId = null) {
  const id = Number(conferenceId);
  const current = await fetchSessionById(id);
  if (!current) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  if (actorId && current.created_by && Number(current.created_by) !== Number(actorId)) {
    const err = new Error('Только создатель конференции может менять настройки');
    err.status = 403;
    err.expose = true;
    throw err;
  }
  if (!['draft', 'scheduled'].includes(current.status)) {
    const err = new Error('Редактировать можно только черновик или запланированную конференцию');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  // Переиспользуем upsert-логику через contact, но с session_id
  return upsertSessionForContact(current.contact_user_id, {
    ...payload,
    session_id: id,
    create_new: false
  }, actorId);
}

async function listInvitesForUser(userId) {
  const uid = await assertRegisteredUser(userId);
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline
     FROM conference_sessions s
     INNER JOIN conference_participants cp
       ON cp.conference_id = s.id AND cp.user_id = $1 AND cp.role = 'participant'
     WHERE s.status = ANY($3::text[])
     ORDER BY s.updated_at DESC
     LIMIT 20`,
    [uid, encryptionKey, UPCOMING_STATUSES]
  );
  const hostNames = new Map();
  for (const hostId of new Set(rows.map((row) => row.created_by).filter(Boolean))) {
    hostNames.set(hostId, (await getContactIdentities(hostId)).name);
  }
  return rows.map((row) => ({
    ...mapSessionRow(row),
    host_id: row.created_by,
    host_name: hostNames.get(row.created_by) || null
  }));
}

/**
 * Inbox «Личные звонки»: upcoming, где я host или participant (1:1 + multi).
 */
async function listMyUpcomingCalls(userId, { limit = 50 } = {}) {
  const uid = await assertRegisteredUser(userId);
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       s.*,
       CASE WHEN s.notes_encrypted IS NULL OR s.notes_encrypted = '' THEN NULL
            ELSE decrypt_text(s.notes_encrypted, $2) END AS notes,
       CASE WHEN s.presentation_outline_encrypted IS NULL OR s.presentation_outline_encrypted = '' THEN NULL
            ELSE decrypt_text(s.presentation_outline_encrypted, $2) END AS presentation_outline,
       (
         SELECT COUNT(*)::int FROM conference_participants cp2
         WHERE cp2.conference_id = s.id
       ) AS participant_count,
       CASE
         WHEN s.created_by = $1 THEN 'host'
         ELSE COALESCE(
           (SELECT cp.role FROM conference_participants cp
            WHERE cp.conference_id = s.id AND cp.user_id = $1 LIMIT 1),
           'participant'
         )
       END AS my_role
     FROM conference_sessions s
     WHERE s.status = ANY($4::text[])
       AND (
         s.created_by = $1
         OR EXISTS (
           SELECT 1 FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = $1
         )
       )
     ORDER BY
       CASE
         WHEN s.status = 'live' THEN 0
         WHEN s.status = 'pending_confirm' THEN 1
         ELSE 2
       END,
       COALESCE(s.scheduled_at, s.updated_at) ASC
     LIMIT $3`,
    [uid, encryptionKey, safeLimit, UPCOMING_STATUSES]
  );

  const calls = [];
  for (const row of rows) {
    const mapped = mapSessionRow(row);
    const isMulti = Boolean(row.is_multi);
    let peerName = null;
    let peerId = null;
    if (!isMulti) {
      peerId = Number(mapped.contact_user_id) === uid
        ? Number(mapped.created_by)
        : Number(mapped.contact_user_id);
      if (Number.isInteger(peerId) && peerId > 0 && peerId !== uid) {
        try {
          const identity = await getContactIdentities(peerId);
          peerName = identity.name || null;
        } catch (_) {
          peerName = null;
        }
      }
    }
    calls.push({
      ...mapped,
      kind: isMulti ? 'multi' : 'one_to_one',
      my_role: row.my_role,
      participant_count: row.participant_count || 0,
      peer_id: peerId,
      peer_name: peerName,
      title: mapped.title
        || (isMulti ? null : peerName)
        || null
    });
  }
  return calls;
}

async function countMyUpcomingCalls(userId) {
  const uid = await assertRegisteredUser(userId);
  const { rows } = await db.getQuery()(
    `SELECT COUNT(*)::int AS cnt
     FROM conference_sessions s
     WHERE s.status = ANY($2::text[])
       AND (
         s.created_by = $1
         OR EXISTS (
           SELECT 1 FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = $1
         )
       )`,
    [uid, UPCOMING_STATUSES]
  );
  return rows[0]?.cnt || 0;
}

/**
 * Слоты календаря для кнопки «Звонок» (TZ_CALL_SYSTEM):
 * 1:1 — окна peer (личная доступность, иначе система);
 * мульти / solo — окна организатора (actor).
 * Занятость: окна-владелец + остальные участники (чтобы не назначить поверх чужого звонка).
 */
async function listCallCalendarSlots(actorId, { peerIds = [], from, to } = {}) {
  const hostId = await assertRegisteredUser(actorId);
  const peers = [];
  const seen = new Set([hostId]);
  for (const raw of peerIds) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    peers.push(await assertRegisteredUser(id));
  }
  // Своя карточка /contacts/:myId/conference: peer = host → режим solo (только окна host).
  const solo = !peers.length;
  if (!solo && peers.length > MAX_PARTICIPANTS) {
    const err = new Error(`Максимум ${MAX_PARTICIPANTS} участника`);
    err.status = 400;
    err.expose = true;
    err.code = 'MULTI_COUNT';
    throw err;
  }

  const mode = solo ? 'solo' : peers.length === 1 ? 'one_to_one' : 'multi';
  // 1:1 → peer; solo/мульти → организатор
  const hoursOwnerId = mode === 'one_to_one' ? peers[0] : hostId;
  const availability = await require('./userCallAvailabilityService').resolveAvailability(
    hoursOwnerId,
    { fallback: mode === 'one_to_one' ? 'open' : 'system' }
  );
  const { slotRange } = require('./voiceCallSlotTime');
  const hours = availability.booking_hours;
  const slotMinutes = availability.slot_minutes;
  const all = slotRange(
    { booking_hours: hours, booking_slot_minutes: slotMinutes },
    from,
    to
  );

  const involved = solo ? [hostId] : [hostId, ...peers];
  const { rows } = await db.getQuery()(
    `SELECT DISTINCT s.scheduled_at,
       s.scheduled_at + ($2::text || ' minutes')::interval AS occupied_until
     FROM conference_sessions s
     WHERE s.status = ANY($3::text[])
       AND s.scheduled_at IS NOT NULL
       AND s.scheduled_at >= NOW()
       AND (
         s.created_by = ANY($1::int[])
         OR s.contact_user_id = ANY($1::int[])
         OR EXISTS (
           SELECT 1 FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = ANY($1::int[])
         )
       )`,
    [involved, String(slotMinutes), OCCUPY_STATUSES]
  );
  const occupied = rows.map((row) => ({
    starts_at: new Date(row.scheduled_at).toISOString(),
    occupied_until: new Date(row.occupied_until).toISOString(),
  }));
  const free = all.filter((iso) => {
    const start = new Date(iso).getTime();
    const end = start + slotMinutes * 60 * 1000;
    return !occupied.some((item) => (
      new Date(item.starts_at).getTime() < end
      && new Date(item.occupied_until).getTime() > start
    ));
  });

  return {
    mode,
    peer_ids: peers,
    hours_owner_id: hoursOwnerId,
    availability_source: availability.source,
    slot_minutes: slotMinutes,
    time_zone: hours.timeZone,
    booking_hours: hours,
    slots: free.map((starts_at) => ({ starts_at })),
    occupied
  };
}

/**
 * Назначить звонок из contacts-list / календаря. 1 peer → 1:1; 2–3 → multi.
 */
async function scheduleCallFromContacts(actorId, payload = {}) {
  const hostId = await assertRegisteredUser(actorId);
  const rawIds = payload.userIds || payload.ids || payload.peerIds || [];
  const peers = [];
  const seen = new Set([hostId]);
  for (const raw of rawIds) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    peers.push(await assertRegisteredUser(id));
  }
  if (!peers.length) {
    const err = new Error('Выберите хотя бы одного участника');
    err.status = 400;
    err.expose = true;
    err.code = 'NO_PEERS';
    throw err;
  }
  if (peers.length > MAX_PARTICIPANTS) {
    const err = new Error(`Максимум ${MAX_PARTICIPANTS} участника`);
    err.status = 400;
    err.expose = true;
    err.code = 'MULTI_COUNT';
    throw err;
  }

  const scheduledAt = payload.scheduled_at;
  const startNow = payload.start_now === true;
  if (!scheduledAt && (!startNow || peers.length !== 1)) {
    const err = new Error('Выберите слот в календаре');
    err.status = 400;
    err.expose = true;
    err.code = 'SLOT_REQUIRED';
    throw err;
  }

  const title = payload.title !== undefined
    ? (String(payload.title || '').trim().slice(0, 200) || null)
    : null;

  if (peers.length === 1) {
    const peerId = peers[0];
    const data = await upsertSessionForContact(
      peerId,
      {
        create_new: true,
        title: title || 'Звонок 1:1',
        scheduled_at: scheduledAt || null,
        schedule: Boolean(scheduledAt),
        peer_confirm: Boolean(scheduledAt),
        notify_email: payload.notify_email !== undefined ? Boolean(payload.notify_email) : true,
        notify_telegram: payload.notify_telegram !== undefined ? Boolean(payload.notify_telegram) : false
      },
      hostId
    );
    if (startNow && !scheduledAt) {
      const liveData = await startSession(data.session.id, hostId);
      let notificationResult = null;
      let notificationsQueued = false;
      try {
        const conferenceMagicLinkService = require('./conferenceMagicLinkService');
        notificationResult = await conferenceMagicLinkService.sendMagicLinkNotifications(liveData.session.id, {
          channels: {
            email: Boolean(data.contact?.email),
            telegram: Boolean(data.contact?.telegram)
          },
          userId: peerId
        });
        notificationsQueued = Boolean(
          notificationResult?.emailed || notificationResult?.telegramSent
        );
      } catch (e) {
        notificationResult = {
          emailed: false,
          telegramSent: false,
          emailError: e.message || String(e)
        };
      }
      // Время в календарях — момент старта; после письма, чтобы к «сейчас» не цеплялся .ics
      await db.getQuery()(
        `UPDATE conference_sessions SET scheduled_at = started_at
         WHERE id = $1 AND scheduled_at IS NULL AND started_at IS NOT NULL`,
        [liveData.session.id]
      );
      return {
        kind: 'one_to_one',
        start_now: true,
        session: {
          ...liveData.session,
          scheduled_at: liveData.session.scheduled_at || liveData.session.started_at
        },
        contact: liveData.contact || data.contact,
        notificationsQueued,
        notificationResult
      };
    }
    return {
      kind: 'one_to_one',
      session: data.session,
      contact: data.contact,
      notificationsQueued: data.notificationsQueued,
      notificationResult: data.notificationResult
    };
  }

  const data = await createMultiSession(
    peers,
    {
      title: title || `Конференция (${peers.length})`,
      scheduled_at: scheduledAt,
      schedule: true,
      peer_confirm: true,
      notify_email: payload.notify_email !== undefined ? Boolean(payload.notify_email) : true,
      notify_telegram: payload.notify_telegram !== undefined ? Boolean(payload.notify_telegram) : false,
      guest_language: payload.guest_language,
      host_language: payload.host_language
    },
    hostId
  );
  return {
    kind: 'multi',
    session: data.session,
    participants: data.participants,
    contact: data.contact,
    notifications: data.notifications
  };
}

async function updateSessionLanguages(conferenceId, actorId, payload = {}) {
  const id = Number(conferenceId);
  const uid = Number(actorId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(uid) || uid <= 0) {
    const err = new Error('Некорректный запрос');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  if (!['draft', 'scheduled', 'live'].includes(session.status)) {
    const err = new Error('Язык можно менять только в активной или запланированной конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const { rows: partRows } = await db.getQuery()(
    `SELECT role FROM conference_participants WHERE conference_id = $1 AND user_id = $2`,
    [id, uid]
  );
  const isHost =
    Number(session.created_by) === uid || partRows[0]?.role === 'host';
  const isPrimary = Number(session.contact_user_id) === uid;

  let guestLanguage = session.guest_language;
  let hostLanguage = session.host_language;

  if (payload.guest_language !== undefined) {
    if (!isPrimary && !isHost) {
      const err = new Error('Язык клиента может менять только основной участник или host');
      err.status = 403;
      err.expose = true;
      throw err;
    }
    guestLanguage = normalizeLanguage(payload.guest_language, session.guest_language || 'en');
  }
  if (payload.host_language !== undefined) {
    if (!isHost) {
      const err = new Error('Язык редактора может менять только host');
      err.status = 403;
      err.expose = true;
      throw err;
    }
    hostLanguage = normalizeLanguage(payload.host_language, session.host_language || 'ru');
  }

  if (payload.guest_language === undefined && payload.host_language === undefined) {
    const err = new Error('Укажите guest_language и/или host_language');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  await db.getQuery()(
    `UPDATE conference_sessions
     SET guest_language = $2,
         host_language = $3,
         updated_at = NOW()
     WHERE id = $1`,
    [id, guestLanguage, hostLanguage]
  );

  return fetchSessionById(id);
}

async function getSession(conferenceId) {
  const id = Number(conferenceId);
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Некорректный id конференции');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const session = await fetchSessionById(id);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  const contact = await getContactIdentities(session.contact_user_id);
  return {
    session,
    contact
  };
}

async function assertPeerParticipant(session, actorId) {
  const uid = Number(actorId);
  const hostId = Number(session.created_by);
  if (!Number.isInteger(uid) || uid <= 0) {
    const err = new Error('Требуется аутентификация');
    err.status = 401;
    err.expose = true;
    throw err;
  }
  if (uid === hostId) {
    const err = new Error('Организатор не подтверждает свой запрос этим действием');
    err.status = 403;
    err.expose = true;
    err.code = 'HOST_NOT_PEER';
    throw err;
  }
  const { rows } = await db.getQuery()(
    `SELECT 1 FROM conference_participants
     WHERE conference_id = $1 AND user_id = $2 AND role = 'participant'
     LIMIT 1`,
    [session.id, uid]
  );
  const isPrimaryContact = Number(session.contact_user_id) === uid;
  if (!rows.length && !isPrimaryContact) {
    const err = new Error('Только участник может принять или отклонить звонок');
    err.status = 403;
    err.expose = true;
    err.code = 'NOT_PEER';
    throw err;
  }
  return uid;
}

/**
 * Peer accept: pending_confirm → scheduled (мульти — достаточно одного peer).
 */
async function acceptCallByPeer(conferenceId, actorId) {
  const session = await fetchSessionById(conferenceId);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  await assertPeerParticipant(session, actorId);
  if (session.status !== 'pending_confirm') {
    const err = new Error(
      session.status === 'scheduled'
        ? 'Звонок уже подтверждён'
        : 'Нельзя подтвердить звонок в текущем статусе'
    );
    err.status = 400;
    err.expose = true;
    err.code = 'NOT_PENDING';
    throw err;
  }
  await db.getQuery()(
    `UPDATE conference_sessions
     SET status = 'scheduled', updated_at = NOW()
     WHERE id = $1 AND status = 'pending_confirm'`,
    [session.id]
  );
  const updated = await fetchSessionById(session.id);
  let notify = null;
  try {
    notify = await require('./conferenceMagicLinkService').notifyCallAccepted(
      session.id,
      actorId
    );
  } catch (e) {
    const logger = require('../utils/logger');
    logger.error('[conference] accept notify ics:', e);
  }
  return {
    session: updated,
    contact: await getContactIdentities(session.contact_user_id),
    notify
  };
}

/**
 * Peer decline: pending_confirm|scheduled → cancelled + уведомления.
 */
async function declineCallByPeer(conferenceId, actorId, { reason = null } = {}) {
  const session = await fetchSessionById(conferenceId);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  const peerId = await assertPeerParticipant(session, actorId);
  if (!['pending_confirm', 'scheduled'].includes(session.status)) {
    const err = new Error('Нельзя отклонить звонок в текущем статусе');
    err.status = 400;
    err.expose = true;
    err.code = 'NOT_DECLINABLE';
    throw err;
  }
  await db.getQuery()(
    `UPDATE conference_sessions
     SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND status = ANY($2::text[])`,
    [session.id, ['pending_confirm', 'scheduled']]
  );
  const updated = await fetchSessionById(session.id);
  let notify = null;
  try {
    notify = await require('./conferenceMagicLinkService').notifyCallDeclined(
      session.id,
      peerId,
      { reason }
    );
  } catch (e) {
    const logger = require('../utils/logger');
    logger.error('[conference] decline notify:', e);
  }
  return {
    session: updated,
    contact: await getContactIdentities(session.contact_user_id),
    notify
  };
}

/**
 * Host cancel: draft|pending_confirm|scheduled → cancelled + уведомления участникам.
 */
async function cancelCallByHost(conferenceId, actorId, { reason = null } = {}) {
  const session = await fetchSessionById(conferenceId);
  if (!session) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  const uid = Number(actorId);
  if (!Number.isInteger(uid) || uid <= 0) {
    const err = new Error('Требуется аутентификация');
    err.status = 401;
    err.expose = true;
    throw err;
  }
  if (Number(session.created_by) !== uid) {
    const err = new Error('Только организатор может отменить звонок');
    err.status = 403;
    err.expose = true;
    err.code = 'NOT_HOST';
    throw err;
  }
  const cancellable = ['draft', 'pending_confirm', 'scheduled'];
  if (!cancellable.includes(session.status)) {
    const err = new Error(
      session.status === 'live'
        ? 'Эфир уже идёт — завершите звонок, а не отменяйте'
        : 'Нельзя отменить звонок в текущем статусе'
    );
    err.status = 400;
    err.expose = true;
    err.code = 'NOT_CANCELLABLE';
    throw err;
  }
  await db.getQuery()(
    `UPDATE conference_sessions
     SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND status = ANY($2::text[])`,
    [session.id, cancellable]
  );
  const updated = await fetchSessionById(session.id);
  let notify = null;
  try {
    notify = await require('./conferenceMagicLinkService').notifyCallCancelledByHost(
      session.id,
      uid,
      { reason }
    );
  } catch (e) {
    const logger = require('../utils/logger');
    logger.error('[conference] host cancel notify:', e);
  }
  return {
    session: updated,
    contact: await getContactIdentities(session.contact_user_id),
    notify
  };
}

module.exports = {
  parseContactUserId,
  assertRegisteredUser,
  fetchSessionById,
  getContactIdentities,
  listSessionsForContact,
  getEditableSessionForContact,
  upsertSessionForContact,
  startSession,
  endSession,
  getSession,
  listParticipants,
  addParticipant,
  removeParticipant,
  buildSessionAnalytics,
  createMultiSession,
  listMultiSessionsForEditor,
  listHostedSessions,
  updateSessionById,
  updateSessionLanguages,
  listInvitesForUser,
  listMyUpcomingCalls,
  countMyUpcomingCalls,
  listCallCalendarSlots,
  scheduleCallFromContacts,
  acceptCallByPeer,
  declineCallByPeer,
  cancelCallByHost,
  getScheduleSlotMinutes,
  getSessionStartWindow,
  assertSessionStartWindow,
  canStartSessionNow,
  lockScheduleParticipants,
  assertNoParticipantOverlap,
  MAX_PARTICIPANTS,
  STATUSES,
  OCCUPY_STATUSES,
  UPCOMING_STATUSES,
  STARTABLE_STATUSES
};
