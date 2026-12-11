/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * LiveKit tokens для видеокомнаты ИИ-конференции (срез B).
 */

const logger = require('../utils/logger');
const conferenceRealtimeService = require('./conferenceRealtimeService');
const conferenceService = require('./conferenceService');
const db = require('../db');

function getConfig() {
  return {
    apiKey: String(process.env.LIVEKIT_API_KEY || '').trim(),
    apiSecret: String(process.env.LIVEKIT_API_SECRET || '').trim(),
    // URL для браузера (host), не для docker-сети
    url: process.env.LIVEKIT_URL || 'ws://localhost:7880'
  };
}

function isLiveKitConfigUnsafe(cfg) {
  return !cfg.apiKey
    || !cfg.apiSecret
    || cfg.apiKey === 'devkey'
    || cfg.apiSecret === 'secret';
}

function roomNameForConference(conferenceId) {
  return `conference-${conferenceId}`;
}

async function ensureRoomId(conferenceId) {
  const id = Number(conferenceId);
  const { session } = await conferenceService.getSession(id);
  if (session.room_id) return session.room_id;

  const roomId = roomNameForConference(id);
  await db.getQuery()(
    `UPDATE conference_sessions SET room_id = $2, updated_at = NOW() WHERE id = $1`,
    [id, roomId]
  );
  return roomId;
}

/**
 * JWT для участника конференции.
 */
async function createParticipantToken(conferenceId, actorId) {
  const membership = await conferenceRealtimeService.assertConferenceMember(
    conferenceId,
    actorId
  );
  const conf = membership.session;
  if (!['draft', 'scheduled', 'live'].includes(conf.status)) {
    const err = new Error('Конференция не активна для видео');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg)) {
    const err = new Error('LiveKit не настроен (LIVEKIT_API_KEY / SECRET)');
    err.status = 503;
    err.code = 'LIVEKIT_NOT_CONFIGURED';
    throw err;
  }

  let AccessToken;
  try {
    ({ AccessToken } = require('livekit-server-sdk'));
  } catch (e) {
    logger.error('[conferenceLivekit] livekit-server-sdk missing:', e.message);
    const err = new Error('Пакет livekit-server-sdk не установлен');
    err.status = 503;
    err.code = 'LIVEKIT_SDK_MISSING';
    throw err;
  }

  const roomName = await ensureRoomId(conferenceId);
  const identity = `user-${actorId}`;
  const name = membership.isHost || membership.role === 'host' ? `host-${actorId}` : `guest-${actorId}`;

  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity,
    name,
    ttl: '2h'
  });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true
  });

  const token = await at.toJwt();
  logger.info(`[conferenceLivekit] token room=${roomName} identity=${identity}`);

  return {
    token,
    url: cfg.url,
    roomName,
    identity,
    role: membership.role,
    isHost: membership.isHost
  };
}

function roomServiceHost() {
  const explicit = process.env.LIVEKIT_API_URL || process.env.LIVEKIT_HOST || '';
  if (explicit) return String(explicit).replace(/^ws/i, 'http');
  return 'http://dapp-livekit:7880';
}

async function deleteConferenceRoom(conferenceId) {
  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg)) {
    logger.warn('[conferenceLivekit] deleteRoom skipped: LiveKit credentials are not configured');
    return;
  }
  let RoomServiceClient;
  try {
    ({ RoomServiceClient } = require('livekit-server-sdk'));
  } catch (e) {
    logger.warn('[conferenceLivekit] sdk:', e.message);
    return;
  }
  if (typeof RoomServiceClient !== 'function') {
    logger.warn('[conferenceLivekit] RoomServiceClient missing');
    return;
  }
  const roomName = roomNameForConference(conferenceId);
  try {
    const svc = new RoomServiceClient(roomServiceHost(), cfg.apiKey, cfg.apiSecret);
    await svc.deleteRoom(roomName);
    logger.info(`[conferenceLivekit] room deleted ${roomName}`);
  } catch (e) {
    logger.warn(`[conferenceLivekit] deleteRoom ${roomName}:`, e?.message || e);
  }
}

async function disconnectUserFromLiveConferences(userId) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return 0;
  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg)) {
    logger.warn('[conferenceLivekit] disconnect user skipped: LiveKit credentials are not configured');
    return 0;
  }

  let RoomServiceClient;
  try {
    ({ RoomServiceClient } = require('livekit-server-sdk'));
  } catch (e) {
    logger.warn('[conferenceLivekit] sdk:', e.message);
    return 0;
  }

  const { rows } = await db.getQuery()(
    `SELECT DISTINCT s.id, s.room_id
     FROM conference_sessions s
     WHERE s.status = 'live'
       AND (
         s.created_by = $1
         OR s.contact_user_id = $1
         OR EXISTS (
           SELECT 1
           FROM conference_participants cp
           WHERE cp.conference_id = s.id AND cp.user_id = $1
         )
       )`,
    [id]
  );
  if (!rows.length) return 0;

  const svc = new RoomServiceClient(roomServiceHost(), cfg.apiKey, cfg.apiSecret);
  const identity = `user-${id}`;
  let disconnected = 0;
  for (const row of rows) {
    const roomName = row.room_id || roomNameForConference(row.id);
    try {
      await svc.removeParticipant(roomName, identity);
      disconnected += 1;
      logger.info(`[conferenceLivekit] participant removed room=${roomName} identity=${identity}`);
    } catch (e) {
      logger.warn(`[conferenceLivekit] removeParticipant ${roomName}/${identity}:`, e?.message || e);
    }
  }
  return disconnected;
}

/**
 * Токен входящего звонка гость/пользователь → редактор (inbound_calls); членство проверяет вызывающий.
 */
async function createInboundCallToken({ roomName, identity, name }) {
  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg)) {
    const err = new Error('LiveKit не настроен: задайте LIVEKIT_API_KEY и LIVEKIT_API_SECRET');
    err.status = 503;
    err.code = 'LIVEKIT_NOT_CONFIGURED';
    throw err;
  }
  const { AccessToken } = require('livekit-server-sdk');
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity, name, ttl: '1h' });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false
  });
  const token = await at.toJwt();
  logger.info(`[conferenceLivekit] inbound token room=${roomName} identity=${identity}`);
  return { token, url: cfg.url, roomName, identity };
}

async function deleteRoomByName(roomName) {
  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg) || !roomName) return;
  try {
    const { RoomServiceClient } = require('livekit-server-sdk');
    const svc = new RoomServiceClient(roomServiceHost(), cfg.apiKey, cfg.apiSecret);
    await svc.deleteRoom(roomName);
  } catch (e) {
    logger.debug(`[conferenceLivekit] deleteRoom ${roomName}: ${e?.message || e}`);
  }
}

const EMPTY_SWEEP_INTERVAL_MS = 60 * 1000;
// Обрыв связи / перезагрузка вкладки не должны завершать конференцию
const EMPTY_GRACE_MS = 3 * 60 * 1000;
const emptySince = new Map();
let emptySweepTimer = null;

/** Идущие конференции без людей в комнате LiveKit дольше EMPTY_GRACE_MS → endSession. */
async function endEmptyLiveConferences() {
  const cfg = getConfig();
  if (isLiveKitConfigUnsafe(cfg)) return 0;
  const { rows } = await db.getQuery()(
    `SELECT id, room_id FROM conference_sessions WHERE status = 'live'`
  );
  const liveIds = new Set(rows.map((row) => Number(row.id)));
  for (const id of emptySince.keys()) {
    if (!liveIds.has(id)) emptySince.delete(id);
  }
  if (!rows.length) return 0;

  const { RoomServiceClient } = require('livekit-server-sdk');
  const svc = new RoomServiceClient(roomServiceHost(), cfg.apiKey, cfg.apiSecret);
  const roomOf = (row) => row.room_id || roomNameForConference(row.id);
  // Ошибка связи с LiveKit — пропускаем цикл, а не считаем комнаты пустыми
  const existing = new Set((await svc.listRooms(rows.map(roomOf))).map((room) => room.name));

  const now = Date.now();
  let ended = 0;
  for (const row of rows) {
    const id = Number(row.id);
    const roomName = roomOf(row);
    let people = 0;
    if (existing.has(roomName)) {
      const participants = await svc.listParticipants(roomName);
      people = participants.filter((p) => String(p.identity || '').startsWith('user-')).length;
    }
    if (people > 0) {
      emptySince.delete(id);
      continue;
    }
    if (!emptySince.has(id)) {
      emptySince.set(id, now);
      continue;
    }
    if (now - emptySince.get(id) < EMPTY_GRACE_MS) continue;
    emptySince.delete(id);
    try {
      await conferenceService.endSession(id);
      ended += 1;
      logger.info(`[conferenceLivekit] auto-ended empty conference ${id} room=${roomName}`);
    } catch (e) {
      logger.warn(`[conferenceLivekit] auto-end ${id}:`, e?.message || e);
    }
  }
  return ended;
}

function startEmptyRoomSweeper() {
  if (emptySweepTimer) return;
  emptySweepTimer = setInterval(() => {
    endEmptyLiveConferences().catch((e) => {
      logger.warn('[conferenceLivekit] empty sweep:', e?.message || e);
    });
  }, EMPTY_SWEEP_INTERVAL_MS);
  emptySweepTimer.unref();
}

module.exports = {
  getConfig,
  endEmptyLiveConferences,
  startEmptyRoomSweeper,
  createParticipantToken,
  ensureRoomId,
  roomNameForConference,
  deleteConferenceRoom,
  disconnectUserFromLiveConferences,
  createInboundCallToken,
  deleteRoomByName
};
