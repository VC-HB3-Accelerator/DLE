/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * In-app напоминания календаря: за 30 и за 5 минут до CRM / конференции (пока открыта вкладка).
 */

import { ref } from 'vue';
import crmCalendarService from '@/services/crmCalendarService';
import { playNotifySound } from '@/utils/notifySound';

const OFFSETS_MIN = [30, 5];
const POLL_MS = 30000;
const LOOKAHEAD_MS = 35 * 60 * 1000;
/** Если опрос промахнулся мимо точной секунды — всё ещё показать в этом окне */
const LATE_GRACE_MS = 90 * 1000;

const active = ref(null);
const queue = [];

let pollTimer = null;
let startedForUserId = null;
const pendingTimeouts = new Map();
const scheduledKeys = new Set();

function storageKey(userId, kind, id, offsetMin) {
  return `cal-remind:${userId}:${kind}:${id}:${offsetMin}`;
}

function wasShown(key) {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch (_) {
    return false;
  }
}

function markShown(key) {
  try {
    sessionStorage.setItem(key, '1');
  } catch (_) {
    /* ignore quota / private mode */
  }
}

function clearPending() {
  pendingTimeouts.forEach((tid) => clearTimeout(tid));
  pendingTimeouts.clear();
  scheduledKeys.clear();
}

function pump() {
  if (active.value) return;
  const next = queue.shift();
  if (!next) return;
  active.value = next;
  playNotifySound();
}

function enqueue(notice) {
  const key = notice.key;
  if (!key || wasShown(key)) return;
  if (active.value?.key === key) return;
  if (queue.some((n) => n.key === key)) return;
  markShown(key);
  queue.push(notice);
  pump();
}

function buildNotice(item, offsetMin, userId) {
  const kind = item.kind === 'crm' ? 'crm' : 'conference';
  return {
    key: storageKey(userId, kind, item.id, offsetMin),
    id: item.id,
    kind,
    title: item.title || '',
    starts_at: item.starts_at,
    contact_user_id: item.contact_user_id ?? null,
    session_id: kind === 'conference' ? (item.session_id ?? item.id) : null,
    offsetMin,
  };
}

function scheduleItem(item, userId) {
  if (!item?.id || !item.starts_at) return;
  const starts = new Date(item.starts_at).getTime();
  if (Number.isNaN(starts)) return;

  for (const offsetMin of OFFSETS_MIN) {
    const key = storageKey(userId, item.kind, item.id, offsetMin);
    if (wasShown(key) || scheduledKeys.has(key)) continue;

    const fireAt = starts - offsetMin * 60 * 1000;
    const now = Date.now();

    if (fireAt <= now) {
      if (now < starts && now - fireAt <= LATE_GRACE_MS) {
        enqueue(buildNotice(item, offsetMin, userId));
      }
      continue;
    }

    const delay = fireAt - now;
    if (delay > LOOKAHEAD_MS + POLL_MS) continue;

    scheduledKeys.add(key);
    const tid = setTimeout(() => {
      pendingTimeouts.delete(key);
      scheduledKeys.delete(key);
      enqueue(buildNotice(item, offsetMin, userId));
    }, delay);
    pendingTimeouts.set(key, tid);
  }
}

async function refresh(userId) {
  if (!userId) return;
  const from = new Date().toISOString();
  const to = new Date(Date.now() + LOOKAHEAD_MS).toISOString();
  try {
    const data = await crmCalendarService.listUpcomingReminders({ from, to });
    const items = Array.isArray(data?.items) ? data.items : [];
    items.forEach((item) => scheduleItem(item, userId));
  } catch (_) {
    /* тихий fail: следующий poll */
  }
}

export function dismissCalendarReminder() {
  active.value = null;
  pump();
}

export function getCalendarReminderLink(notice) {
  if (!notice) return null;
  if (notice.kind === 'conference') {
    const sessionId = notice.session_id || notice.id;
    if (sessionId) {
      return { name: 'hub-conference-live', params: { sessionId: String(sessionId) } };
    }
    if (notice.contact_user_id) {
      return { name: 'contact-conference', params: { id: String(notice.contact_user_id) } };
    }
  }
  if (notice.contact_user_id) {
    return { name: 'contact-details', params: { id: String(notice.contact_user_id) } };
  }
  return null;
}

export function startCalendarReminders(userId) {
  const uid = userId != null && userId !== '' ? Number(userId) || userId : null;
  if (!uid) return;
  if (startedForUserId != null && String(startedForUserId) === String(uid) && pollTimer) {
    return;
  }
  stopCalendarReminders();
  startedForUserId = uid;
  refresh(uid);
  pollTimer = setInterval(() => refresh(uid), POLL_MS);
}

export function stopCalendarReminders() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  clearPending();
  queue.length = 0;
  active.value = null;
  startedForUserId = null;
}

export function useCalendarReminders() {
  return {
    active,
    dismiss: dismissCalendarReminder,
    getLink: getCalendarReminderLink,
    start: startCalendarReminders,
    stop: stopCalendarReminders,
  };
}
