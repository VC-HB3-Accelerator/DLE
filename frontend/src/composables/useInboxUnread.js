/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Общий счётчик непрочитанных входящих (public + личка) для шапки и сайдбара.
 * Подписки на WS — один раз на приложение (startInboxUnread из NewMessageOverlay).
 */

import { computed, ref } from 'vue';
import { getInboxUnreadCount, markInboxPublicRead } from '@/services/messagesService';
import wsModule from '@/services/websocketService';

const counts = ref({ public: 0, private: 0, total: 0 });
let started = false;
let reloadTimer = null;
const unsubscribers = [];

async function load() {
  try {
    const data = await getInboxUnreadCount();
    counts.value = {
      public: Number(data?.public) || 0,
      private: Number(data?.private) || 0,
      total: Number(data?.total) || 0,
    };
  } catch {
    /* следующее событие обновит */
  }
}

export function refreshInboxUnread() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(load, 300);
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshInboxUnread();
}

export function startInboxUnread() {
  if (started) return;
  started = true;
  const { websocketService } = wsModule;
  unsubscribers.push(
    websocketService.onPersistent('new-message-notice', refreshInboxUnread),
    websocketService.onPersistent('inbox-unread-changed', refreshInboxUnread),
    websocketService.onPersistent('connected', refreshInboxUnread)
  );
  document.addEventListener('visibilitychange', onVisibilityChange);
  load();
}

export function stopInboxUnread() {
  if (!started) return;
  started = false;
  unsubscribers.splice(0).forEach((off) => off());
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (reloadTimer) clearTimeout(reloadTimer);
  counts.value = { public: 0, private: 0, total: 0 };
}

/** Открыт чат карточки: peerId — чужая, null — своя. */
export async function markInboxCardRead(peerId = null) {
  try {
    await markInboxPublicRead(peerId);
  } catch {
    /* не критично */
  }
  refreshInboxUnread();
}

export function useInboxUnread() {
  return {
    unreadTotal: computed(() => counts.value.total),
    unreadPublic: computed(() => counts.value.public),
    unreadPrivate: computed(() => counts.value.private),
  };
}
