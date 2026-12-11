/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Входящий аудиозвонок гость/пользователь → редактор из пула двух линий.
 * SoT: ТЗ/новые/TZ_GUEST_EDITOR_AUDIO_INBOUND.ru.md
 *
 * Состояние звонка — в БД (inbound_calls); таймеры кольца/очереди проверяет tick по deadline_at.
 * Рассчитано на один процесс backend.
 */

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const db = require('../db');
const logger = require('../utils/logger');

const RING_TIMEOUT_MS = 45 * 1000;
const QUEUE_TOTAL_MS = 15 * 1000;
const QUEUE_LIMIT = 20;
const BUSY_BUFFER_MINUTES = 5;
const RATE_WINDOW_MINUTES = 15;
const RATE_LIMIT_CALLER = 5;
const RATE_LIMIT_IP = 20;
const RETENTION_DAYS = 90;
const STALE_ON_BOOT_MS = 2 * 60 * 1000;
const OFFLINE_GRACE_MS = 15 * 1000;
const RECORDING_UPLOAD_WINDOW_MS = 15 * 60 * 1000;
const DISK_MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
const TICK_MS = 1000;
const CLEANUP_MS = 6 * 60 * 60 * 1000;

const ACTIVE_STATUSES = ['dialing', 'queued', 'ringing', 'live'];
const UNSEEN_OUTCOMES = ['missed', 'declined', 'queue_timeout', 'no_lines'];

let tickTimer = null;
let cleanupTimer = null;
let ticking = false;
/** callId → { editorOfflineSince, callerOfflineSince, callerSeen } для live */
const presence = new Map();

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.expose = status < 500;
  err.code = code;
  return err;
}

function q() {
  return db.getQuery();
}

function wsHub() {
  return require('../wsHub');
}

function recordingsDir() {
  return path.join(__dirname, '..', 'uploads', 'inbound-calls');
}

function normalizeGuestId(raw) {
  return wsHub().normalizeWebGuestId(raw) || null;
}

function callerFromReq(req) {
  const userId = Number(req.session?.userId);
  if (Number.isInteger(userId) && userId > 0) {
    return { userId, guestId: null };
  }
  const guestId = normalizeGuestId(req.body?.guestId || req.query?.guestId || req.session?.guestId);
  if (!guestId) return null;
  return { userId: null, guestId };
}

function isSameCaller(row, caller) {
  if (!row || !caller) return false;
  if (caller.userId) return Number(row.caller_user_id) === Number(caller.userId);
  return Boolean(caller.guestId) && row.caller_guest_id === caller.guestId;
}

// --- пул -------------------------------------------------------------------

async function getPoolUserIds() {
  const { rows } = await q()(`SELECT pool_user_ids FROM inbound_call_settings WHERE id = 1`);
  const ids = (rows[0]?.pool_user_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length) return ids.slice(0, 2);
  try {
    const { getBookingEditorId } = require('./listingContactService');
    const fallback = await getBookingEditorId();
    return fallback ? [fallback] : [];
  } catch (_) {
    return [];
  }
}

async function getSettings() {
  const { rows } = await q()(
    `SELECT pool_user_ids, updated_by, updated_at FROM inbound_call_settings WHERE id = 1`
  );
  const row = rows[0] || {};
  const stored = (row.pool_user_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const effective = await getPoolUserIds();
  return {
    pool_user_ids: stored,
    effective_pool_user_ids: effective,
    fallback_used: stored.length === 0 && effective.length > 0,
    updated_by: row.updated_by || null,
    updated_at: row.updated_at || null,
  };
}

async function isPlatformEditorUser(userId) {
  const accessResolver = require('./accessResolverService');
  const access = await accessResolver.resolveAccess(Number(userId));
  return accessResolver.isPlatformEditor(access);
}

async function saveSettings({ poolUserIds }, updatedBy) {
  const raw = Array.isArray(poolUserIds) ? poolUserIds : [];
  const ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length > 2) throw httpError(400, 'POOL_TOO_BIG', 'В пуле не больше двух линий');
  for (const id of ids) {
    if (!(await isPlatformEditorUser(id))) {
      throw httpError(400, 'POOL_NOT_EDITOR', `Пользователь #${id} не редактор`);
    }
  }
  await q()(
    `INSERT INTO inbound_call_settings (id, pool_user_ids, updated_by, updated_at)
     VALUES (1, $1::int[], $2, NOW())
     ON CONFLICT (id) DO UPDATE SET pool_user_ids = EXCLUDED.pool_user_ids,
       updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [ids, updatedBy || null]
  );
  notifyJournal();
  setImmediate(() => pump().catch((e) => logger.warn('[inboundCall] pump:', e.message)));
  return getSettings();
}

async function listEditors() {
  const encryptionKey = require('../utils/encryptionUtils').getEncryptionKey();
  const { rows } = await q()(
    `SELECT id,
            CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(first_name_encrypted, $1) END AS first_name,
            CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(last_name_encrypted, $1) END AS last_name
     FROM users WHERE role = 'editor' ORDER BY id`,
    [encryptionKey]
  );
  return rows.map((r) => ({
    id: r.id,
    name: [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || `#${r.id}`,
  }));
}

// --- занятость линии (§3.1) -------------------------------------------------

function withinHours(hours, now = new Date()) {
  const { partsInZone, weekdayFromYmd } = require('./voiceCallSlotTime');
  const p = partsInZone(now, hours.timeZone);
  const wd = weekdayFromYmd(p.year, p.month, p.day);
  if (!hours.weekdays.includes(wd)) return false;
  const minutes = p.hour * 60 + p.minute;
  return minutes >= hours.startHour * 60 && minutes < hours.endHour * 60;
}

async function lineState(userId, { excludeCallId = null } = {}) {
  const uid = Number(userId);
  const online = wsHub().isUserOnline(uid);
  const { resolveAvailability } = require('./userCallAvailabilityService');
  const availability = await resolveAvailability(uid);
  const inHours = withinHours(availability.booking_hours);
  const slotMinutes = Number(availability.slot_minutes) || 30;

  const { rows: onInbound } = await q()(
    `SELECT 1 FROM inbound_calls
     WHERE ($2::uuid IS NULL OR id <> $2::uuid)
       AND (
         (status = 'live' AND answered_by = $1)
         OR (status = 'ringing' AND $1 = ANY(rung_user_ids) AND NOT ($1 = ANY(declined_user_ids)))
       )
     LIMIT 1`,
    [uid, excludeCallId]
  );

  let conferenceBusy = false;
  try {
    const { rows } = await q()(
      `SELECT 1 FROM conference_sessions s
       WHERE (
           s.created_by = $1 OR s.contact_user_id = $1
           OR EXISTS (SELECT 1 FROM conference_participants cp WHERE cp.conference_id = s.id AND cp.user_id = $1)
         )
         AND (
           s.status = 'live'
           OR (
             s.status = 'scheduled' AND s.scheduled_at IS NOT NULL
             AND s.scheduled_at <= NOW() + ($2::text || ' minutes')::interval
             AND s.scheduled_at + ($3::text || ' minutes')::interval > NOW()
           )
         )
       LIMIT 1`,
      [uid, String(BUSY_BUFFER_MINUTES), String(slotMinutes)]
    );
    conferenceBusy = rows.length > 0;
  } catch (e) {
    logger.warn('[inboundCall] conference busy check:', e.message);
  }

  let bookingBusy = false;
  try {
    const { rows } = await q()(
      `SELECT 1 FROM ai_call_bookings
       WHERE editor_user_id = $1 AND status = 'scheduled'
         AND starts_at <= NOW() + ($2::text || ' minutes')::interval
         AND starts_at + (minutes::text || ' minutes')::interval > NOW()
       LIMIT 1`,
      [uid, String(BUSY_BUFFER_MINUTES)]
    );
    bookingBusy = rows.length > 0;
  } catch (e) {
    logger.warn('[inboundCall] booking busy check:', e.message);
  }

  const busyOther = conferenceBusy || bookingBusy;
  let state = 'available';
  if (!online) state = 'offline';
  else if (!inHours) state = 'busy_other';
  else if (onInbound.length) state = 'on_call';
  else if (busyOther) state = 'busy_other';

  return {
    user_id: uid,
    state,
    online,
    in_hours: inHours,
    /** Линия может освободиться скоро — есть смысл ждать в очереди. */
    alive: online && inHours,
  };
}

async function poolStates(opts) {
  const ids = await getPoolUserIds();
  const states = [];
  for (const id of ids) {
    states.push(await lineState(id, opts));
  }
  return states;
}

// --- уведомления -------------------------------------------------------------

function publicCall(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    outcome: row.outcome || null,
    deadline_at: row.deadline_at ? new Date(row.deadline_at).toISOString() : null,
    came_from_queue: Boolean(row.came_from_queue),
    recording_notice: true,
    ...extra,
  };
}

function pagePayload(row) {
  if (!row?.page_id && !row?.source_url) return null;
  return {
    id: row.page_id || null,
    title: row.page_title || null,
    source_url: row.source_url || null,
  };
}

async function queuePosition(row) {
  if (!row || row.status !== 'queued') return null;
  const { rows } = await q()(
    `SELECT COUNT(*)::int AS n FROM inbound_calls
     WHERE status = 'queued' AND (queued_at, id) <= ($1::timestamptz, $2::uuid)`,
    [row.queued_at, row.id]
  );
  return rows[0]?.n || 1;
}

async function notifyCaller(row) {
  if (!row) return;
  const payload = {
    type: 'inbound-call-state',
    call: publicCall(row, { position: await queuePosition(row) }),
  };
  try {
    if (row.caller_user_id) wsHub().sendToUser(row.caller_user_id, payload);
    else if (row.caller_guest_id) wsHub().sendToGuestSockets(row.caller_guest_id, payload);
  } catch (e) {
    logger.warn('[inboundCall] notify caller:', e.message);
  }
}

function notifyEditors(userIds, payload) {
  for (const uid of userIds || []) {
    try {
      wsHub().sendToUser(uid, payload);
    } catch (e) {
      logger.warn('[inboundCall] notify editor:', e.message);
    }
  }
}

function notifyJournal() {
  try {
    wsHub().broadcastToEditors({ type: 'inbound-calls-journal-updated', timestamp: Date.now() });
  } catch (_) { /* ignore */ }
}

async function editorCardForRow(row) {
  return {
    id: row.id,
    caller: await callerLabel(row),
    page: pagePayload(row),
    deadline_at: row.deadline_at ? new Date(row.deadline_at).toISOString() : null,
  };
}

async function callerLabel(row) {
  if (row.caller_user_id) {
    try {
      const encryptionKey = require('../utils/encryptionUtils').getEncryptionKey();
      const { rows } = await q()(
        `SELECT
           CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
                ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
           CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
                ELSE decrypt_text(last_name_encrypted, $2) END AS last_name
         FROM users WHERE id = $1`,
        [row.caller_user_id, encryptionKey]
      );
      const name = [rows[0]?.first_name, rows[0]?.last_name].filter(Boolean).join(' ').trim();
      return { kind: 'user', user_id: row.caller_user_id, name: name || `#${row.caller_user_id}` };
    } catch (_) {
      return { kind: 'user', user_id: row.caller_user_id, name: `#${row.caller_user_id}` };
    }
  }
  return { kind: 'guest', user_id: row.contact_user_id || null, name: null };
}

async function ringEditors(row, userIds) {
  const card = await editorCardForRow(row);
  notifyEditors(userIds, { type: 'inbound-call-ringing', call: card });
}

// --- переходы ----------------------------------------------------------------

async function loadCall(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null;
  const { rows } = await q()(`SELECT * FROM inbound_calls WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function endCall(id, outcome, { fromStatuses = ACTIVE_STATUSES } = {}) {
  const { rows } = await q()(
    `UPDATE inbound_calls
     SET status = 'ended', outcome = COALESCE(outcome, $2), ended_at = NOW(),
         deadline_at = NULL, updated_at = NOW(),
         seen = CASE WHEN $2 = ANY($4::text[]) THEN FALSE ELSE seen END
     WHERE id = $1 AND status = ANY($3::text[])
     RETURNING *`,
    [id, outcome, fromStatuses, UNSEEN_OUTCOMES]
  );
  const row = rows[0];
  if (!row) return null;
  presence.delete(row.id);
  if (row.room_name) {
    deleteRoom(row.room_name).catch(() => {});
  }
  await notifyCaller(row);
  const editors = new Set([...(row.rung_user_ids || []), row.answered_by].filter(Boolean).map(Number));
  notifyEditors([...editors], { type: 'inbound-call-cancelled', id: row.id, outcome: row.outcome });
  notifyJournal();
  setImmediate(() => pump().catch((e) => logger.warn('[inboundCall] pump:', e.message)));
  return row;
}

async function countRecent(column, value) {
  const { rows } = await q()(
    `SELECT COUNT(*)::int AS n FROM inbound_calls
     WHERE ${column} = $1 AND outcome IS DISTINCT FROM 'rate_limited'
       AND created_at > NOW() - ($2::text || ' minutes')::interval`,
    [value, String(RATE_WINDOW_MINUTES)]
  );
  return rows[0]?.n || 0;
}

async function resolvePage(pageId) {
  const id = Number(pageId);
  if (!Number.isInteger(id) || id <= 0) return null;
  try {
    const { resolvePageMeta } = require('./listingContactService');
    const meta = await resolvePageMeta(id);
    return meta ? { id: meta.id, title: meta.title } : null;
  } catch (_) {
    return null;
  }
}

async function insertCall(fields) {
  const id = crypto.randomUUID();
  const { rows } = await q()(
    `INSERT INTO inbound_calls (
       id, caller_guest_id, caller_user_id, contact_user_id, caller_ip, page_id, page_title,
       source_url, status, outcome, came_from_queue, rung_user_ids, queued_at, ring_started_at,
       deadline_at, ended_at, seen
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12::int[],
       CASE WHEN $9 = 'queued' THEN NOW() END,
       CASE WHEN $9 = 'ringing' THEN NOW() END,
       $13, CASE WHEN $9 = 'ended' THEN NOW() END,
       $14
     ) RETURNING *`,
    [
      id,
      fields.guestId || null,
      fields.userId || null,
      fields.userId || null,
      fields.ip || null,
      fields.page?.id || null,
      fields.page?.title || null,
      fields.sourceUrl || null,
      fields.status,
      fields.outcome || null,
      Boolean(fields.cameFromQueue),
      fields.rungUserIds || [],
      fields.deadlineAt || null,
      !UNSEEN_OUTCOMES.includes(fields.outcome),
    ]
  );
  return rows[0];
}

async function startCall({ caller, ip, pageId, sourceUrl = null, noMic = false }) {
  if (!caller) throw httpError(400, 'CALLER_REQUIRED', 'Нет сессии звонящего');
  if (caller.userId && await isPlatformEditorUser(caller.userId)) {
    throw httpError(403, 'EDITOR_CANNOT_CALL', 'Редактору звонок сотруднику недоступен');
  }

  const activeCol = caller.userId ? 'caller_user_id' : 'caller_guest_id';
  const activeVal = caller.userId || caller.guestId;
  const { rows: active } = await q()(
    `SELECT * FROM inbound_calls WHERE ${activeCol} = $1 AND status <> 'ended' LIMIT 1`,
    [activeVal]
  );
  if (active[0]) {
    return publicCall(active[0], { position: await queuePosition(active[0]) });
  }

  const page = await resolvePage(pageId);
  const base = { guestId: caller.guestId, userId: caller.userId, ip, page, sourceUrl };

  const byCaller = await countRecent(activeCol, activeVal);
  const byIp = ip ? await countRecent('caller_ip', ip) : 0;
  if (byCaller >= RATE_LIMIT_CALLER || byIp >= RATE_LIMIT_IP) {
    const row = await insertCall({ ...base, status: 'ended', outcome: 'rate_limited' });
    notifyJournal();
    return publicCall(row);
  }
  if (noMic) {
    const row = await insertCall({ ...base, status: 'ended', outcome: 'no_mic' });
    notifyJournal();
    return publicCall(row);
  }

  const states = await poolStates();
  const available = states.filter((s) => s.state === 'available').map((s) => s.user_id);
  const anyAlive = states.some((s) => s.alive);

  let row;
  try {
    if (available.length) {
      row = await insertCall({
        ...base,
        status: 'ringing',
        rungUserIds: available,
        deadlineAt: new Date(Date.now() + RING_TIMEOUT_MS),
      });
      await ringEditors(row, available);
    } else if (anyAlive) {
      const { rows } = await q()(`SELECT COUNT(*)::int AS n FROM inbound_calls WHERE status = 'queued'`);
      if ((rows[0]?.n || 0) >= QUEUE_LIMIT) {
        row = await insertCall({ ...base, status: 'ended', outcome: 'no_lines' });
      } else {
        row = await insertCall({
          ...base,
          status: 'queued',
          cameFromQueue: true,
          deadlineAt: new Date(Date.now() + QUEUE_TOTAL_MS),
        });
      }
    } else {
      row = await insertCall({ ...base, status: 'ended', outcome: 'no_lines' });
    }
  } catch (e) {
    if (e.code === '23505') {
      const { rows: again } = await q()(
        `SELECT * FROM inbound_calls WHERE ${activeCol} = $1 AND status <> 'ended' LIMIT 1`,
        [activeVal]
      );
      if (again[0]) return publicCall(again[0], { position: await queuePosition(again[0]) });
    }
    throw e;
  }

  notifyJournal();
  logger.info(`[inboundCall] start id=${row.id} status=${row.status} outcome=${row.outcome || '-'}`);
  return publicCall(row, { position: await queuePosition(row) });
}

async function getCallForCaller(id, caller) {
  const row = await loadCall(id);
  if (!row || !isSameCaller(row, caller)) throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  return publicCall(row, { position: await queuePosition(row) });
}

async function cancelByCaller(id, caller, reason) {
  const row = await loadCall(id);
  if (!row || !isSameCaller(row, caller)) throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  if (row.status === 'ended') return publicCall(row);
  if (row.status === 'live') {
    const ended = await endCall(row.id, reason === 'dropped' ? 'dropped' : 'answered', { fromStatuses: ['live'] });
    return publicCall(ended || row);
  }
  const outcome = reason === 'no_mic' ? 'no_mic' : 'caller_cancelled';
  const ended = await endCall(row.id, outcome, { fromStatuses: ['dialing', 'queued', 'ringing'] });
  return publicCall(ended || (await loadCall(id)));
}

async function markHandoffAi(id, caller) {
  const row = await loadCall(id);
  if (!row || !isSameCaller(row, caller)) throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  await q()(`UPDATE inbound_calls SET handoff_ai = TRUE, updated_at = NOW() WHERE id = $1`, [id]);
  notifyJournal();
  return { ok: true };
}

async function leaveContact(id, caller, { phone, telegram }) {
  const row = await loadCall(id);
  if (!row || !isSameCaller(row, caller)) throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  if (row.status !== 'ended') throw httpError(409, 'CALL_ACTIVE', 'Звонок ещё идёт');
  const cleanPhone = String(phone || '').replace(/[^\d+()\-\s]/g, '').trim().slice(0, 32);
  const cleanTg = String(telegram || '').replace(/[^\w@.+-]/g, '').trim().slice(0, 64);
  if (!/\d/.test(cleanPhone)) throw httpError(400, 'CONTACT_REQUIRED', 'Укажите телефон');

  let contactUserId = row.contact_user_id || row.caller_user_id || null;
  if (!contactUserId && row.caller_guest_id) {
    try {
      const { ensureWebGuestUserId } = require('./listingContactService');
      contactUserId = await ensureWebGuestUserId(row.caller_guest_id);
    } catch (e) {
      logger.warn('[inboundCall] guest contact:', e.message);
    }
  }

  const encryptionKey = require('../utils/encryptionUtils').getEncryptionKey();
  await q()(
    `UPDATE inbound_calls
     SET contact_phone_encrypted = CASE WHEN $2 = '' THEN NULL ELSE encrypt_text($2, $4) END,
         contact_telegram_encrypted = CASE WHEN $3 = '' THEN NULL ELSE encrypt_text($3, $4) END,
         contact_left_at = NOW(), contact_user_id = COALESCE($5, contact_user_id),
         seen = FALSE, updated_at = NOW()
     WHERE id = $1`,
    [id, cleanPhone, cleanTg, encryptionKey, contactUserId]
  );
  try {
    wsHub().broadcastContactsUpdate();
  } catch (_) { /* ignore */ }
  notifyJournal();
  return { ok: true };
}

async function assertPoolEditor(userId) {
  const pool = await getPoolUserIds();
  if (!pool.includes(Number(userId))) {
    throw httpError(403, 'NOT_IN_POOL', 'Вы не на линии входящих');
  }
}

async function accept(id, userId) {
  const uid = Number(userId);
  await assertPoolEditor(uid);
  const { rows } = await q()(
    `UPDATE inbound_calls
     SET status = 'live', answered_by = $2, answered_at = NOW(), deadline_at = NULL,
         room_name = 'inbound-' || id::text, updated_at = NOW()
     WHERE id = $1 AND status = 'ringing'
       AND $2 = ANY(rung_user_ids) AND NOT ($2 = ANY(declined_user_ids))
     RETURNING *`,
    [id, uid]
  );
  const row = rows[0];
  if (!row) {
    const current = await loadCall(id);
    if (current?.status === 'live') throw httpError(409, 'ALREADY_TAKEN', 'Уже ответил коллега');
    throw httpError(409, 'CALL_GONE', 'Звонок уже завершён');
  }

  let contactUserId = row.contact_user_id;
  if (!contactUserId && row.caller_guest_id) {
    try {
      const { ensureWebGuestUserId } = require('./listingContactService');
      contactUserId = await ensureWebGuestUserId(row.caller_guest_id);
      await q()(`UPDATE inbound_calls SET contact_user_id = $2 WHERE id = $1`, [row.id, contactUserId]);
      row.contact_user_id = contactUserId;
    } catch (e) {
      logger.warn('[inboundCall] guest contact on accept:', e.message);
    }
  }

  presence.set(row.id, { editorOfflineSince: null, callerOfflineSince: null, callerSeen: false });
  await notifyCaller(row);
  const others = (row.rung_user_ids || []).map(Number);
  notifyEditors(others, { type: 'inbound-call-taken', id: row.id, by: uid });
  notifyJournal();
  logger.info(`[inboundCall] accept id=${row.id} by=${uid}`);
  const disk = await recordingAllowed();
  return {
    ...publicCall(row),
    caller: await callerLabel(row),
    page: pagePayload(row),
    recording_allowed: disk.allowed,
  };
}

async function decline(id, userId) {
  const uid = Number(userId);
  await assertPoolEditor(uid);
  const { rows } = await q()(
    `UPDATE inbound_calls
     SET declined_user_ids = array_append(declined_user_ids, $2), updated_at = NOW()
     WHERE id = $1 AND status = 'ringing'
       AND $2 = ANY(rung_user_ids) AND NOT ($2 = ANY(declined_user_ids))
     RETURNING *`,
    [id, uid]
  );
  const row = rows[0];
  notifyEditors([uid], { type: 'inbound-call-cancelled', id, outcome: null });
  if (!row) return { ok: true };
  const rung = new Set((row.rung_user_ids || []).map(Number));
  const declined = new Set((row.declined_user_ids || []).map(Number));
  const allDeclined = [...rung].every((u) => declined.has(u));
  if (allDeclined) {
    await endCall(row.id, 'declined', { fromStatuses: ['ringing'] });
  }
  return { ok: true };
}

async function hangupByEditor(id, userId, reason) {
  const row = await loadCall(id);
  if (!row || Number(row.answered_by) !== Number(userId)) {
    throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  }
  if (row.status !== 'live') return publicCall(row);
  const ended = await endCall(row.id, reason === 'dropped' ? 'dropped' : 'answered', { fromStatuses: ['live'] });
  return publicCall(ended || row);
}

async function incomingFor(userId) {
  const uid = Number(userId);
  const { rows } = await q()(
    `SELECT * FROM inbound_calls
     WHERE (status = 'ringing' AND $1 = ANY(rung_user_ids) AND NOT ($1 = ANY(declined_user_ids)))
        OR (status = 'live' AND answered_by = $1)
     ORDER BY created_at ASC`,
    [uid]
  );
  const ringing = [];
  let live = null;
  for (const row of rows) {
    if (row.status === 'live') {
      live = { ...publicCall(row), caller: await callerLabel(row), page: pagePayload(row) };
    } else {
      ringing.push(await editorCardForRow(row));
    }
  }
  return { ringing, live };
}

// --- LiveKit -----------------------------------------------------------------

async function livekitToken(id, { caller = null, editorId = null } = {}) {
  const row = await loadCall(id);
  if (!row || row.status !== 'live' || !row.room_name) {
    throw httpError(409, 'CALL_NOT_LIVE', 'Разговор не идёт');
  }
  let identity;
  let name;
  if (editorId) {
    if (Number(row.answered_by) !== Number(editorId)) throw httpError(403, 'FORBIDDEN', 'Чужой звонок');
    identity = `user-${Number(editorId)}`;
    name = `editor-${Number(editorId)}`;
  } else {
    if (!isSameCaller(row, caller)) throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
    identity = caller.userId ? `user-${caller.userId}` : `guest-${caller.guestId}`;
    name = 'caller';
  }

  const { createInboundCallToken } = require('./conferenceLivekitService');
  const out = await createInboundCallToken({ roomName: row.room_name, identity, name });
  return { token: out.token, url: out.url, room_name: out.roomName, identity: out.identity };
}

async function deleteRoom(roomName) {
  const { deleteRoomByName } = require('./conferenceLivekitService');
  await deleteRoomByName(roomName);
}

// --- запись (§5) -----------------------------------------------------------

async function freeDiskBytes() {
  const dir = recordingsDir();
  await fsp.mkdir(dir, { recursive: true });
  if (typeof fsp.statfs !== 'function') return Number.MAX_SAFE_INTEGER;
  const st = await fsp.statfs(dir);
  return Number(st.bavail) * Number(st.bsize);
}

async function recordingAllowed() {
  try {
    const free = await freeDiskBytes();
    return { allowed: free >= DISK_MIN_FREE_BYTES, free_bytes: free };
  } catch (e) {
    logger.warn('[inboundCall] statfs:', e.message);
    return { allowed: true, free_bytes: null };
  }
}

async function markRecordingSkipped(id, userId) {
  await q()(
    `UPDATE inbound_calls SET recording = 'skipped_disk', updated_at = NOW()
     WHERE id = $1 AND answered_by = $2 AND recording = 'none'`,
    [id, Number(userId)]
  );
  notifyJournal();
}

/**
 * Куски MediaRecorder одной сессии склеиваются дописыванием: offset = уже принятые байты.
 * offset=0 — файл заново; несовпадение offset → 409, клиент шлёт всё с 0.
 */
async function saveRecording(id, userId, file, { final, offset = 0 }) {
  const row = await loadCall(id);
  if (!row || Number(row.answered_by) !== Number(userId)) {
    throw httpError(404, 'CALL_NOT_FOUND', 'Звонок не найден');
  }
  if (row.status !== 'live') {
    const endedAt = row.ended_at ? new Date(row.ended_at).getTime() : 0;
    if (!endedAt || Date.now() - endedAt > RECORDING_UPLOAD_WINDOW_MS) {
      throw httpError(409, 'UPLOAD_WINDOW_CLOSED', 'Время загрузки записи истекло');
    }
  }
  if (!file?.buffer?.length) throw httpError(400, 'FILE_REQUIRED', 'Нет файла записи');
  const mime = String(file.mimetype || '').toLowerCase();
  if (!/^audio\/(webm|ogg|mp4)/.test(mime)) {
    throw httpError(400, 'UNSUPPORTED_TYPE', 'Поддерживается только аудио webm/ogg/mp4');
  }

  const disk = await recordingAllowed();
  if (!disk.allowed && !row.recording_path) {
    await markRecordingSkipped(id, userId);
    throw httpError(507, 'DISK_LOW', 'Запись недоступна: мало места на диске');
  }

  const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
  const fileName = `${row.id}.${ext}`;
  const target = path.join(recordingsDir(), fileName);
  const start = Math.max(0, Number(offset) || 0);

  let size;
  if (start === 0) {
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, file.buffer);
    await fsp.rename(tmp, target);
    size = file.buffer.length;
  } else {
    const current = row.recording_path === fileName
      ? await fsp.stat(target).then((s) => s.size).catch(() => -1)
      : -1;
    if (current !== start) {
      const err = httpError(409, 'OFFSET_MISMATCH', 'Кусок записи не совпал — нужен полный файл');
      err.size = current;
      throw err;
    }
    await fsp.appendFile(target, file.buffer);
    size = start + file.buffer.length;
  }

  const status = final ? 'saved' : 'partial';
  await q()(
    `UPDATE inbound_calls
     SET recording = $2, recording_path = $3, recording_bytes = $4, updated_at = NOW()
     WHERE id = $1`,
    [row.id, status, fileName, size]
  );
  if (final) notifyJournal();
  return { recording: status, bytes: size };
}

async function recordingFile(id) {
  const row = await loadCall(id);
  if (!row?.recording_path) throw httpError(404, 'RECORDING_NOT_FOUND', 'Записи нет');
  const safeName = path.basename(row.recording_path);
  const full = path.join(recordingsDir(), safeName);
  if (!fs.existsSync(full)) throw httpError(404, 'RECORDING_NOT_FOUND', 'Файл записи не найден');
  const ext = path.extname(safeName).slice(1);
  const mime = ext === 'm4a' ? 'audio/mp4' : ext === 'ogg' ? 'audio/ogg' : 'audio/webm';
  return { path: full, mime, name: safeName };
}

// --- журнал (§7) -------------------------------------------------------------

async function listJournal({ limit = 50, offset = 0, outcome = null, answeredBy = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const encryptionKey = require('../utils/encryptionUtils').getEncryptionKey();
  const params = [encryptionKey];
  const where = [];
  if (outcome === 'missed_all') {
    where.push(`c.outcome = ANY('{missed,declined,queue_timeout,no_lines}'::text[])`);
  } else if (outcome) {
    params.push(String(outcome));
    where.push(`c.outcome = $${params.length}`);
  }
  if (answeredBy) {
    params.push(Number(answeredBy));
    where.push(`c.answered_by = $${params.length}`);
  }
  params.push(safeLimit, safeOffset);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await q()(
    `SELECT c.*,
       CASE WHEN c.contact_phone_encrypted IS NULL THEN NULL
            ELSE decrypt_text(c.contact_phone_encrypted, $1) END AS contact_phone,
       CASE WHEN c.contact_telegram_encrypted IS NULL THEN NULL
            ELSE decrypt_text(c.contact_telegram_encrypted, $1) END AS contact_telegram,
       CASE WHEN u.first_name_encrypted IS NULL OR u.first_name_encrypted = '' THEN NULL
            ELSE decrypt_text(u.first_name_encrypted, $1) END AS answered_first_name,
       CASE WHEN u.last_name_encrypted IS NULL OR u.last_name_encrypted = '' THEN NULL
            ELSE decrypt_text(u.last_name_encrypted, $1) END AS answered_last_name,
       COUNT(*) OVER() AS total_count
     FROM inbound_calls c
     LEFT JOIN users u ON u.id = c.answered_by
     ${whereSql}
     ORDER BY c.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = rows[0] ? Number(rows[0].total_count) : 0;
  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      status: r.status,
      outcome: r.outcome,
      caller_kind: r.caller_user_id ? 'user' : 'guest',
      caller_user_id: r.caller_user_id,
      contact_user_id: r.contact_user_id,
      caller_ip: r.caller_ip,
      page: pagePayload(r),
      answered_by: r.answered_by,
      answered_by_name: r.answered_by
        ? ([r.answered_first_name, r.answered_last_name].filter(Boolean).join(' ').trim() || `#${r.answered_by}`)
        : null,
      answered_at: r.answered_at,
      ended_at: r.ended_at,
      duration_seconds: r.answered_at && r.ended_at
        ? Math.max(0, Math.round((new Date(r.ended_at) - new Date(r.answered_at)) / 1000))
        : null,
      recording: r.recording,
      has_recording: Boolean(r.recording_path),
      handoff_ai: r.handoff_ai,
      contact_phone: r.contact_phone,
      contact_telegram: r.contact_telegram,
      contact_left_at: r.contact_left_at,
      seen: r.seen,
    })),
  };
}

async function unseenCount() {
  const { rows } = await q()(
    `SELECT COUNT(*)::int AS n FROM inbound_calls
     WHERE seen = FALSE AND (outcome = ANY($1::text[]) OR contact_left_at IS NOT NULL)`,
    [UNSEEN_OUTCOMES]
  );
  return rows[0]?.n || 0;
}

async function markAllSeen() {
  await q()(`UPDATE inbound_calls SET seen = TRUE WHERE seen = FALSE`);
  notifyJournal();
  return { ok: true };
}

// --- фоновые задачи ----------------------------------------------------------

async function pump() {
  const { rows: queued } = await q()(
    `SELECT * FROM inbound_calls WHERE status = 'queued' ORDER BY queued_at ASC, id ASC`
  );
  if (!queued.length) return;
  for (const row of queued) {
    const states = await poolStates();
    const available = states.filter((s) => s.state === 'available').map((s) => s.user_id);
    if (!available.length) break;
    const { rows } = await q()(
      `UPDATE inbound_calls
       SET status = 'ringing', rung_user_ids = $2::int[], ring_started_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = 'queued'
       RETURNING *`,
      [row.id, available]
    );
    if (!rows[0]) continue;
    await ringEditors(rows[0], available);
    await notifyCaller(rows[0]);
  }
  for (const row of queued) {
    const fresh = await loadCall(row.id);
    if (fresh?.status === 'queued') await notifyCaller(fresh);
  }
}

async function expireDeadlines() {
  const { rows } = await q()(
    `SELECT id, status, came_from_queue FROM inbound_calls
     WHERE status IN ('queued', 'ringing') AND deadline_at IS NOT NULL AND deadline_at <= NOW()`
  );
  for (const row of rows) {
    const outcome = row.status === 'queued' || row.came_from_queue ? 'queue_timeout' : 'missed';
    await endCall(row.id, outcome, { fromStatuses: ['queued', 'ringing'] });
  }
}

async function watchLivePresence() {
  const { rows } = await q()(
    `SELECT id, answered_by, caller_user_id, caller_guest_id FROM inbound_calls WHERE status = 'live'`
  );
  const now = Date.now();
  for (const row of rows) {
    const p = presence.get(row.id) || { editorOfflineSince: null, callerOfflineSince: null, callerSeen: false };
    const editorOnline = wsHub().isUserOnline(row.answered_by);
    p.editorOfflineSince = editorOnline ? null : (p.editorOfflineSince || now);
    const callerOnline = row.caller_user_id
      ? wsHub().isUserOnline(row.caller_user_id)
      : wsHub().isGuestOnline(row.caller_guest_id);
    if (callerOnline) p.callerSeen = true;
    p.callerOfflineSince = callerOnline ? null : (p.callerOfflineSince || now);
    presence.set(row.id, p);

    const editorGone = p.editorOfflineSince && now - p.editorOfflineSince > OFFLINE_GRACE_MS;
    const callerGone = p.callerSeen && p.callerOfflineSince && now - p.callerOfflineSince > OFFLINE_GRACE_MS;
    if (editorGone || callerGone) {
      await endCall(row.id, 'dropped', { fromStatuses: ['live'] });
    }
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await expireDeadlines();
    await pump();
    await watchLivePresence();
  } catch (e) {
    logger.warn('[inboundCall] tick:', e.message);
  } finally {
    ticking = false;
  }
}

async function closeStaleOnBoot() {
  const { rows } = await q()(
    `UPDATE inbound_calls
     SET status = 'ended', outcome = COALESCE(outcome, 'dropped'), ended_at = NOW(),
         deadline_at = NULL, updated_at = NOW(),
         recording = CASE WHEN recording = 'none' AND recording_path IS NOT NULL THEN 'partial' ELSE recording END
     WHERE status <> 'ended' AND created_at < NOW() - ($1::text || ' milliseconds')::interval
     RETURNING id`,
    [String(STALE_ON_BOOT_MS)]
  );
  if (rows.length) logger.info(`[inboundCall] closed ${rows.length} stale calls on boot`);
}

async function cleanupOld() {
  const { rows } = await q()(
    `DELETE FROM inbound_calls
     WHERE created_at < NOW() - ($1::text || ' days')::interval
     RETURNING recording_path`,
    [String(RETENTION_DAYS)]
  );
  for (const row of rows) {
    if (!row.recording_path) continue;
    const full = path.join(recordingsDir(), path.basename(row.recording_path));
    await fsp.unlink(full).catch(() => {});
  }
  if (rows.length) logger.info(`[inboundCall] retention: deleted ${rows.length} calls older than ${RETENTION_DAYS}d`);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Удаление из журнала: только завершённые звонки, вместе с файлами записей. */
async function deleteCalls(ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((id) => UUID_RE.test(id)))].slice(0, 500);
  if (!list.length) throw httpError(400, 'IDS_REQUIRED', 'Не выбраны звонки');
  const { rows } = await q()(
    `DELETE FROM inbound_calls
     WHERE id = ANY($1::uuid[]) AND status = 'ended'
     RETURNING id, recording_path`,
    [list]
  );
  for (const row of rows) {
    if (!row.recording_path) continue;
    await fsp.unlink(path.join(recordingsDir(), path.basename(row.recording_path))).catch(() => {});
  }
  if (rows.length) notifyJournal();
  return { deleted: rows.map((r) => r.id), skipped: list.length - rows.length };
}

async function initialize() {
  try {
    await closeStaleOnBoot();
  } catch (e) {
    if (e.code === '42P01') {
      logger.warn('[inboundCall] таблица inbound_calls не создана (миграция 264) — входящие звонки выключены');
      return;
    }
    logger.warn('[inboundCall] boot cleanup:', e.message);
  }
  if (!tickTimer) {
    tickTimer = setInterval(() => { tick(); }, TICK_MS);
    if (tickTimer.unref) tickTimer.unref();
  }
  if (!cleanupTimer) {
    cleanupTimer = setInterval(() => {
      cleanupOld().catch((e) => logger.warn('[inboundCall] retention:', e.message));
    }, CLEANUP_MS);
    if (cleanupTimer.unref) cleanupTimer.unref();
    setTimeout(() => {
      cleanupOld().catch((e) => logger.warn('[inboundCall] retention:', e.message));
    }, 60 * 1000).unref?.();
  }
}

function stop() {
  if (tickTimer) clearInterval(tickTimer);
  if (cleanupTimer) clearInterval(cleanupTimer);
  tickTimer = null;
  cleanupTimer = null;
}

module.exports = {
  RING_TIMEOUT_MS,
  QUEUE_TOTAL_MS,
  QUEUE_LIMIT,
  RATE_LIMIT_CALLER,
  RATE_LIMIT_IP,
  UNSEEN_OUTCOMES,
  callerFromReq,
  isPlatformEditorUser,
  withinHours,
  lineState,
  poolStates,
  getPoolUserIds,
  getSettings,
  saveSettings,
  listEditors,
  startCall,
  getCallForCaller,
  cancelByCaller,
  markHandoffAi,
  leaveContact,
  accept,
  decline,
  hangupByEditor,
  incomingFor,
  livekitToken,
  recordingAllowed,
  markRecordingSkipped,
  saveRecording,
  recordingFile,
  listJournal,
  unseenCount,
  markAllSeen,
  deleteCalls,
  tick,
  expireDeadlines,
  closeStaleOnBoot,
  cleanupOld,
  initialize,
  stop,
};
