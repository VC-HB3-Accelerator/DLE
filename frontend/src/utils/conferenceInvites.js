/**
 * Приглашения в конференции: общий список скрытых участником (окно + баннеры лички).
 */
import { ref } from 'vue';
import conferenceService from '@/services/conferenceService';
import { getFromStorage, setToStorage } from '@/utils/storage';

const DISMISSED_KEY = 'b2b4_dismissed_conference_invites';
const DISMISSED_LIMIT = 50;
// Сервер принимает отказ участника только до эфира (declineCallByPeer)
const SERVER_DECLINABLE = ['pending_confirm', 'scheduled'];

function readDismissed() {
  const raw = getFromStorage(DISMISSED_KEY, []);
  return Array.isArray(raw) ? raw.map(Number).filter(Number.isInteger) : [];
}

export const dismissedConferenceInvites = ref(readDismissed());

export function isConferenceInviteDismissed(id) {
  return dismissedConferenceInvites.value.includes(Number(id));
}

export function dismissConferenceInvite(id) {
  const n = Number(id);
  const next = [...dismissedConferenceInvites.value.filter((x) => x !== n), n].slice(
    -DISMISSED_LIMIT
  );
  dismissedConferenceInvites.value = next;
  setToStorage(DISMISSED_KEY, next);
}

/** Запланированный — отмена на сервере (организатор получит уведомление); идущий — только скрыть у себя. */
export async function declineConferenceInvite(invite) {
  if (SERVER_DECLINABLE.includes(invite?.status)) {
    await conferenceService.declineCall(invite.id);
  }
  dismissConferenceInvite(invite.id);
}
