/**
 * Копия shared/roleNotificationCaps.js для Vite.
 */

export const NOTIFICATION_ROLES = Object.freeze(['guest', 'user', 'readonly', 'editor']);
export const NOTIFICATION_EVENT_KEYS = Object.freeze(['new_message', 'call_event']);
export const NOTIFICATION_CHANNEL_KEYS = Object.freeze(['web', 'email', 'telegram']);

export function roleKeyForNotifications(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'user') return 'user';
  if (value === 'readonly') return 'readonly';
  if (value === 'editor') return 'editor';
  return 'guest';
}

export function cloneDefaultNotifications(role) {
  const roleKey = roleKeyForNotifications(role);
  const hasPersistentIdentities = roleKey !== 'guest';
  const events = {};
  for (const eventKey of NOTIFICATION_EVENT_KEYS) {
    events[eventKey] = {
      web: true,
      email: hasPersistentIdentities,
      telegram: hasPersistentIdentities,
    };
  }
  return events;
}

export function normalizeNotificationsMap(stored, role) {
  const normalized = cloneDefaultNotifications(role);
  if (!stored || typeof stored !== 'object') return normalized;
  for (const eventKey of NOTIFICATION_EVENT_KEYS) {
    const event = stored[eventKey];
    if (!event || typeof event !== 'object') continue;
    for (const channel of NOTIFICATION_CHANNEL_KEYS) {
      if (typeof event[channel] === 'boolean') normalized[eventKey][channel] = event[channel];
    }
    normalized[eventKey].web = true;
  }
  return normalized;
}
