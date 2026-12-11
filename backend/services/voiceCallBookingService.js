/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const crypto = require('crypto');
const db = require('../db');
const conferenceService = require('./conferenceService');
const settingsService = require('./voiceCallSettingsService');
const { ensureVoiceCallSchema } = require('./voiceCallSchema');
const { sanitizeReturnUrl } = require('./voiceCallOwner');
const {
  COMMON_TIME_ZONES,
  normalizeBookingHours,
  slotRange,
  partsInZone
} = require('./voiceCallSlotTime');

function bookingPageUrl() {
  return '/book-call';
}

function allowlistIds(settings) {
  const ids = Array.isArray(settings.booking_editor_user_ids)
    ? settings.booking_editor_user_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  if (ids.length) return [...new Set(ids)];
  const legacy = Number(settings.booking_editor_user_id);
  return Number.isInteger(legacy) && legacy > 0 ? [legacy] : [];
}

async function requireEditorsConfigured() {
  const settings = await settingsService.getSettings();
  const ids = allowlistIds(settings);
  if (!ids.length) {
    const err = new Error('В настройках не выбран сотрудник для записи');
    err.status = 400;
    err.expose = true;
    err.code = 'EDITOR_NOT_SET';
    throw err;
  }
  for (const editorId of ids) {
    await settingsService.assertEditorUser(editorId);
  }
  return { settings, editorIds: ids };
}

function resolveEditorId(editorIds, requested) {
  const want = Number(requested);
  if (Number.isInteger(want) && want > 0 && editorIds.includes(want)) return want;
  return editorIds[0];
}

async function listBookableEditors() {
  await ensureVoiceCallSchema();
  const settings = await settingsService.getSettings();
  const editorIds = allowlistIds(settings);
  if (!editorIds.length) {
    return {
      editors: [],
      default_editor_user_id: null,
      booking_slot_minutes: settings.booking_slot_minutes,
    };
  }
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT id, role,
            CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(first_name_encrypted, $1) END AS first_name,
            CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(last_name_encrypted, $1) END AS last_name
     FROM users WHERE id = ANY($2::int[]) AND role = 'editor'
     ORDER BY id`,
    [encryptionKey, editorIds]
  );
  const byId = new Map(
    rows.map((e) => [
      Number(e.id),
      {
        id: Number(e.id),
        name: [e.first_name, e.last_name].filter(Boolean).join(' ').trim() || `editor #${e.id}`,
      },
    ])
  );
  const editors = editorIds.map((id) => byId.get(id) || { id, name: `editor #${id}` });
  return {
    editors,
    default_editor_user_id: editors[0]?.id || null,
    booking_slot_minutes: settings.booking_slot_minutes,
  };
}

async function listSlots({ from, to, editorUserId } = {}) {
  await ensureVoiceCallSchema();
  const { settings, editorIds } = await requireEditorsConfigured();
  const editorId = resolveEditorId(editorIds, editorUserId);

  const { resolveAvailability } = require('./userCallAvailabilityService');
  const availability = await resolveAvailability(editorId);
  const hours = availability.booking_hours;
  const slotMinutes = Number(availability.slot_minutes) || Number(settings.booking_slot_minutes) || 30;
  const all = slotRange(
    { booking_hours: hours, booking_slot_minutes: slotMinutes },
    from,
    to
  );

  const { rows } = await db.getQuery()(
    `SELECT starts_at, minutes FROM ai_call_bookings
     WHERE editor_user_id = $1 AND status <> 'cancelled' AND starts_at >= NOW()`,
    [editorId]
  );
  const occupied = rows.map((row) => ({
    start: new Date(row.starts_at).getTime(),
    end: new Date(row.starts_at).getTime() + Number(row.minutes || slotMinutes) * 60 * 1000,
  }));

  // Занятость конференций, где сотрудник — host / контакт / участник
  try {
    const occupyStatuses = conferenceService.OCCUPY_STATUSES
      || ['draft', 'pending_confirm', 'scheduled', 'live'];
    const { rows: confRows } = await db.getQuery()(
      `SELECT DISTINCT s.scheduled_at,
         s.scheduled_at + ($2::text || ' minutes')::interval AS occupied_until
       FROM conference_sessions s
       WHERE s.status = ANY($3::text[])
         AND s.scheduled_at IS NOT NULL
         AND s.scheduled_at >= NOW()
         AND (
           s.created_by = $1
           OR s.contact_user_id = $1
           OR EXISTS (
             SELECT 1 FROM conference_participants cp
             WHERE cp.conference_id = s.id AND cp.user_id = $1
           )
         )`,
      [editorId, String(slotMinutes), occupyStatuses]
    );
    for (const row of confRows) {
      occupied.push({
        start: new Date(row.scheduled_at).getTime(),
        end: new Date(row.occupied_until).getTime(),
      });
    }
  } catch (_) {
    /* ignore if conference tables unavailable */
  }

  const slotMs = slotMinutes * 60 * 1000;
  const free = all.filter((iso) => {
    const start = new Date(iso).getTime();
    return !occupied.some((item) => item.start < start + slotMs && item.end > start);
  });
  return {
    editor_user_id: editorId,
    editor_ids: editorIds,
    slot_minutes: slotMinutes,
    time_zone: hours.timeZone,
    booking_hours: hours,
    availability_source: availability.source,
    slots: free.map((starts_at) => ({ starts_at })),
  };
}

async function listSchedule({ editorUserId } = {}) {
  await ensureVoiceCallSchema();
  const settings = await settingsService.getSettings();
  const hours = normalizeBookingHours(settings.booking_hours);
  const editorIds = allowlistIds(settings);
  const editorId = editorIds.length
    ? resolveEditorId(editorIds, editorUserId)
    : settings.booking_editor_user_id;
  let bookings = [];
  if (editorId) {
    const { rows } = await db.getQuery()(
      `SELECT
         b.id, b.starts_at, b.minutes, b.status, b.guest_user_id, b.conference_id,
         cs.status AS conference_status,
         cs.title AS conference_title
       FROM ai_call_bookings b
       LEFT JOIN conference_sessions cs ON cs.id = b.conference_id
       WHERE b.editor_user_id = $1 AND b.status <> 'cancelled' AND b.starts_at >= NOW()
       ORDER BY b.starts_at ASC
       LIMIT 120`,
      [editorId]
    );
    bookings = await Promise.all(
      rows.map(async (row) => {
        let guestName = null;
        let guestEmail = null;
        if (row.guest_user_id) {
          try {
            const identity = await conferenceService.getContactIdentities(row.guest_user_id);
            guestName = identity.name || null;
            guestEmail = identity.email || null;
          } catch (_) {
            /* ignore */
          }
        }
        return {
          id: row.id,
          starts_at: new Date(row.starts_at).toISOString(),
          minutes: Number(row.minutes),
          status: row.status,
          guest_user_id: row.guest_user_id,
          guest_name: guestName,
          guest_email: guestEmail,
          conference_id: row.conference_id,
          conference_status: row.conference_status || null,
          conference_title: row.conference_title || null,
        };
      })
    );
  }
  return {
    editor_user_id: editorId || null,
    editor_ids: editorIds,
    slot_minutes: settings.booking_slot_minutes,
    booking_hours: hours,
    time_zones: COMMON_TIME_ZONES,
    bookings,
  };
}

async function saveSchedule(payload = {}) {
  await ensureVoiceCallSchema();
  const current = await settingsService.getSettings();
  const hours = normalizeBookingHours(
    { ...current.booking_hours, ...(payload.booking_hours || {}) },
    current.booking_hours
  );
  const saved = await settingsService.saveSettings({
    ...current,
    booking_slot_minutes: payload.booking_slot_minutes,
    booking_hours: hours,
  });
  return {
    editor_user_id: saved.booking_editor_user_id,
    editor_ids: saved.booking_editor_user_ids || [],
    slot_minutes: saved.booking_slot_minutes,
    booking_hours: saved.booking_hours,
    time_zones: COMMON_TIME_ZONES,
  };
}

async function bookSlot(owner, startsAt, {
  pageId = null,
  title = null,
  notes = null,
  editorUserId = null,
} = {}) {
  await ensureVoiceCallSchema();
  if (owner.ownerType !== 'user') {
    const err = new Error('Чтобы записаться, войдите в аккаунт');
    err.status = 401;
    err.expose = true;
    err.code = 'AUTH_REQUIRED';
    const returnPath = pageId
      ? `${bookingPageUrl()}?page=${encodeURIComponent(pageId)}`
      : bookingPageUrl();
    err.returnUrl = sanitizeReturnUrl(returnPath);
    throw err;
  }
  const { settings, editorIds } = await requireEditorsConfigured();
  const editorId = resolveEditorId(editorIds, editorUserId);
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) {
    const err = new Error('Выберите слот в будущем');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const { resolveAvailability } = require('./userCallAvailabilityService');
  const availability = await resolveAvailability(editorId);
  const hours = availability.booking_hours;
  const slotMinutes = Number(availability.slot_minutes) || Number(settings.booking_slot_minutes) || 30;

  const allowed = slotRange(
    { booking_hours: hours, booking_slot_minutes: slotMinutes },
    new Date(start.getTime() - 12 * 60 * 60 * 1000).toISOString(),
    new Date(start.getTime() + 12 * 60 * 60 * 1000).toISOString()
  );
  if (!allowed.includes(start.toISOString())) {
    const err = new Error('Этот слот не входит в расписание сотрудника');
    err.status = 400;
    err.expose = true;
    err.code = 'SLOT_OUTSIDE_HOURS';
    throw err;
  }

  let conferenceTitle = String(title || '').trim() || 'Запись на звонок с сотрудником';
  let listingMeta = null;
  const listingPageId = Number(pageId);
  if (Number.isInteger(listingPageId) && listingPageId > 0) {
    try {
      const listingContactService = require('./listingContactService');
      listingMeta = await listingContactService.resolvePageMeta(listingPageId);
      if (listingMeta && !String(title || '').trim()) {
        conferenceTitle = `Звонок по объявлению: ${listingMeta.title}`;
      }
    } catch (_) {
      /* ignore */
    }
  }

  const customNotes = String(notes || '').trim();
  const listingNotes = listingMeta
    ? [
        `Объявление: ${listingMeta.title}`,
        `Ссылка: ${listingMeta.url}`,
        listingMeta.owner_user_id ? `ID автора: ${listingMeta.owner_user_id}` : null,
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  const sessionNotes = [customNotes, listingNotes].filter(Boolean).join('\n\n') || undefined;

  const id = crypto.randomUUID();
  try {
    await db.getQuery()(
      `INSERT INTO ai_call_bookings (id, editor_user_id, guest_user_id, starts_at, minutes, status)
       VALUES ($1,$2,$3,$4,$5,'scheduled')`,
      [id, editorId, owner.ownerUserId, start.toISOString(), slotMinutes]
    );
  } catch (error) {
    if (String(error.message || '').includes('ai_call_bookings_slot_uidx')) {
      const err = new Error('Этот слот уже занят');
      err.status = 409;
      err.expose = true;
      err.code = 'SLOT_TAKEN';
      throw err;
    }
    throw error;
  }

  let created;
  try {
    created = await conferenceService.upsertSessionForContact(
      owner.ownerUserId,
      {
        create_new: true,
        title: conferenceTitle,
        notes: sessionNotes,
        scheduled_at: start.toISOString(),
        schedule: true,
        notify_email: true,
        notify_telegram: true,
        status: 'scheduled',
      },
      editorId
    );
  } catch (error) {
    await db.getQuery()(`DELETE FROM ai_call_bookings WHERE id = $1`, [id]);
    throw error;
  }

  await db.getQuery()(
    `UPDATE ai_call_bookings SET conference_id = $2 WHERE id = $1`,
    [id, created.session?.id || null]
  );

  const tz = normalizeBookingHours(hours).timeZone;
  const local = partsInZone(start, tz);
  return {
    booking_id: id,
    editor_user_id: editorId,
    starts_at: start.toISOString(),
    conference_id: created.session?.id || null,
    returnUrl: sanitizeReturnUrl(`/contacts/${owner.ownerUserId}/conference`) || bookingPageUrl(),
    local_time: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
  };
}

module.exports = {
  listBookableEditors,
  listSlots,
  listSchedule,
  saveSchedule,
  bookSlot,
  slotRange,
};
