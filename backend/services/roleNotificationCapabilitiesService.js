/**
 * Настраиваемые каналы уведомлений по ролям ОС.
 */

const db = require('../db');
const logger = require('../utils/logger');

function loadShared(name) {
  try {
    return require(`/app/shared/${name}`);
  } catch (_) {
    return require(`../../shared/${name}`);
  }
}

const {
  NOTIFICATION_ROLES,
  roleKeyForNotifications,
  cloneDefaultNotifications,
  normalizeNotificationsMap,
  validateNotificationsMatrix,
  isNotificationChannelEnabled,
  buildDefaultMatrix,
} = loadShared('roleNotificationCaps');

let cacheMatrix = null;
let cacheAt = 0;
const CACHE_TTL_MS = 15000;

function invalidateCache() {
  cacheMatrix = null;
  cacheAt = 0;
}

async function getMatrix() {
  const { rows } = await db.getQuery()(
    `SELECT role_key, notifications
       FROM role_notification_capabilities
      WHERE role_key = ANY($1::text[])`,
    [NOTIFICATION_ROLES],
  );
  const storedByRole = Object.fromEntries(rows.map((row) => [row.role_key, row.notifications]));
  const data = {};
  for (const role of NOTIFICATION_ROLES) {
    data[role] = normalizeNotificationsMap(storedByRole[role], role);
  }
  return data;
}

async function getMatrixCached() {
  if (cacheMatrix && Date.now() - cacheAt < CACHE_TTL_MS) return cacheMatrix;
  try {
    cacheMatrix = await getMatrix();
    cacheAt = Date.now();
    return cacheMatrix;
  } catch (error) {
    logger.warn('[roleNotificationCaps] cache fallback defaults:', error.message);
    return buildDefaultMatrix();
  }
}

async function saveMatrix(body, updatedBy) {
  const checked = validateNotificationsMatrix(body);
  if (!checked.ok) {
    const error = new Error(checked.error);
    error.code = checked.error;
    throw error;
  }
  for (const role of NOTIFICATION_ROLES) {
    await db.getQuery()(
      `INSERT INTO role_notification_capabilities
         (role_key, notifications, updated_at, updated_by)
       VALUES ($1, $2::jsonb, NOW(), $3)
       ON CONFLICT (role_key) DO UPDATE SET
         notifications = EXCLUDED.notifications,
         updated_at = NOW(),
         updated_by = EXCLUDED.updated_by`,
      [role, JSON.stringify(checked.data[role]), updatedBy || null],
    );
  }
  invalidateCache();
  return getMatrix();
}

async function roleAllowsNotification(role, eventKey, channel) {
  const roleKey = roleKeyForNotifications(role);
  const matrix = await getMatrixCached();
  const roleMap = matrix[roleKey] || cloneDefaultNotifications(roleKey);
  return isNotificationChannelEnabled(roleMap, eventKey, channel);
}

module.exports = {
  getMatrix,
  getMatrixCached,
  saveMatrix,
  roleAllowsNotification,
  invalidateCache,
};
