/**
 * Матрица каналов уведомлений по ролям ОС.
 * Событие остаётся в веб-чате; матрица управляет дополнительным оповещением по каналам.
 */

const NOTIFICATION_ROLES = Object.freeze(['guest', 'user', 'readonly', 'editor']);
const NOTIFICATION_EVENT_KEYS = Object.freeze(['new_message', 'call_event']);
const NOTIFICATION_CHANNEL_KEYS = Object.freeze(['web', 'email', 'telegram']);

function roleKeyForNotifications(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'user') return 'user';
  if (value === 'readonly') return 'readonly';
  if (value === 'editor') return 'editor';
  return 'guest';
}

function cloneDefaultNotifications(role) {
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

function normalizeNotificationsMap(stored, role) {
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

function validateNotificationsMatrix(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'INVALID_NOTIFICATION_CAPS' };
  }
  const data = {};
  for (const role of NOTIFICATION_ROLES) {
    const roleBlock = body[role];
    if (!roleBlock || typeof roleBlock !== 'object') {
      return { ok: false, error: 'INVALID_NOTIFICATION_CAPS' };
    }
    data[role] = {};
    for (const eventKey of NOTIFICATION_EVENT_KEYS) {
      const event = roleBlock[eventKey];
      if (!event || typeof event !== 'object') {
        return { ok: false, error: 'INVALID_NOTIFICATION_CAPS' };
      }
      data[role][eventKey] = {};
      for (const channel of NOTIFICATION_CHANNEL_KEYS) {
        if (typeof event[channel] !== 'boolean') {
          return { ok: false, error: 'INVALID_NOTIFICATION_CAPS' };
        }
        data[role][eventKey][channel] = event[channel];
      }
      data[role][eventKey].web = true;
    }
  }
  return { ok: true, data };
}

function isNotificationChannelEnabled(map, eventKey, channel) {
  return map?.[eventKey]?.[channel] === true;
}

function buildDefaultMatrix() {
  const data = {};
  for (const role of NOTIFICATION_ROLES) data[role] = cloneDefaultNotifications(role);
  return data;
}

module.exports = {
  NOTIFICATION_ROLES,
  NOTIFICATION_EVENT_KEYS,
  NOTIFICATION_CHANNEL_KEYS,
  roleKeyForNotifications,
  cloneDefaultNotifications,
  normalizeNotificationsMap,
  validateNotificationsMatrix,
  isNotificationChannelEnabled,
  buildDefaultMatrix,
};
