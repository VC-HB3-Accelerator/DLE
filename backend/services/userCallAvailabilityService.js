/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Личная доступность пользователя для слотов звонка.
 * Нет строки → fallback на системные voice_call_settings (TZ_CALL_SYSTEM).
 * Для CRM-планировщика можно запросить open fallback: нет личного профиля = пользователь свободен 24/7.
 */

const db = require('../db');
const settingsService = require('./voiceCallSettingsService');
const {
  COMMON_TIME_ZONES,
  normalizeBookingHours
} = require('./voiceCallSlotTime');

function clampSlotMinutes(value, fallback = 30) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), 10), 180);
}

async function systemFallback() {
  const settings = await settingsService.getSettings();
  const hours = normalizeBookingHours(settings.booking_hours);
  return {
    source: 'system',
    slot_minutes: clampSlotMinutes(settings.booking_slot_minutes, 30),
    booking_hours: hours,
    time_zone: hours.timeZone,
    time_zones: COMMON_TIME_ZONES
  };
}

async function openFallback() {
  const settings = await settingsService.getSettings();
  const hours = normalizeBookingHours({
    startHour: 0,
    endHour: 24,
    timeZone: 'Europe/Moscow',
    weekdays: [0, 1, 2, 3, 4, 5, 6]
  });
  return {
    source: 'open',
    slot_minutes: clampSlotMinutes(settings.booking_slot_minutes, 30),
    booking_hours: hours,
    time_zone: hours.timeZone,
    time_zones: COMMON_TIME_ZONES
  };
}

/**
 * @param {number} userId
 * @param {{ fallback?: 'system'|'open' }} options
 * @returns {Promise<{ source: 'user'|'system'|'open', slot_minutes: number, booking_hours: object, time_zone: string, time_zones?: string[] }>}
 */
async function resolveAvailability(userId, options = {}) {
  const fallbackMode = options?.fallback === 'open' ? 'open' : 'system';
  const fallbackPack = () => (fallbackMode === 'open' ? openFallback() : systemFallback());
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return fallbackPack();
  }
  const { rows } = await db.getQuery()(
    `SELECT booking_slot_minutes, booking_hours_json
     FROM user_call_availability
     WHERE user_id = $1`,
    [uid]
  );
  if (!rows.length) {
    return fallbackPack();
  }
  const row = rows[0];
  let rawHours = row.booking_hours_json;
  if (typeof rawHours === 'string') {
    try {
      rawHours = JSON.parse(rawHours);
    } catch (_) {
      rawHours = null;
    }
  }
  const fallback = await systemFallback();
  const hours = normalizeBookingHours(rawHours, fallback.booking_hours);
  return {
    source: 'user',
    slot_minutes: clampSlotMinutes(row.booking_slot_minutes, fallback.slot_minutes),
    booking_hours: hours,
    time_zone: hours.timeZone,
    time_zones: COMMON_TIME_ZONES
  };
}

async function getMine(userId) {
  const pack = await resolveAvailability(userId);
  return {
    ...pack,
    time_zones: COMMON_TIME_ZONES
  };
}

async function saveMine(userId, payload = {}) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    const err = new Error('Требуется аутентификация');
    err.status = 401;
    err.expose = true;
    throw err;
  }
  const current = await resolveAvailability(uid);
  const hours = normalizeBookingHours(
    { ...current.booking_hours, ...(payload.booking_hours || {}) },
    current.booking_hours
  );
  const slotMinutes = clampSlotMinutes(
    payload.booking_slot_minutes != null ? payload.booking_slot_minutes : current.slot_minutes,
    current.slot_minutes
  );

  await db.getQuery()(
    `INSERT INTO user_call_availability (user_id, booking_slot_minutes, booking_hours_json, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       booking_slot_minutes = EXCLUDED.booking_slot_minutes,
       booking_hours_json = EXCLUDED.booking_hours_json,
       updated_at = NOW()`,
    [uid, slotMinutes, JSON.stringify(hours)]
  );

  return {
    source: 'user',
    slot_minutes: slotMinutes,
    booking_hours: hours,
    time_zone: hours.timeZone,
    time_zones: COMMON_TIME_ZONES
  };
}

module.exports = {
  resolveAvailability,
  getMine,
  saveMine,
  openFallback,
  systemFallback
};
