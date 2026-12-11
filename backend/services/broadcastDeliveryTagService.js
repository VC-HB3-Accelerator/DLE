/**
 * Автотеги после доставки рассылки.
 * Успех → «Рассылка 1» (или BROADCAST_DELIVERY_SUCCESS_TAG).
 * Bounce/отказы → «Не доставлено» (или BROADCAST_DELIVERY_UNDELIVERED_TAG);
 *   при следующем успехе «Не доставлено» снимается.
 * Открытие → «Открытия»; клик → «Клики» (additive).
 */

const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');

const SYSTEM_TAG_TABLE_NAMES = ['Теги клиентов', 'Client tags'];
const DEFAULT_DELIVERY_TAG = 'Рассылка 1';
const DEFAULT_UNDELIVERED_TAG = 'Не доставлено';
const DEFAULT_OPENED_TAG = 'Открытия';
const DEFAULT_CLICKED_TAG = 'Клики';

/** @type {Map<string, number>} */
const tagIdCache = new Map();

function deliveryTagName() {
  const fromEnv = String(process.env.BROADCAST_DELIVERY_SUCCESS_TAG || '').trim();
  return fromEnv || DEFAULT_DELIVERY_TAG;
}

function undeliveredTagName() {
  const fromEnv = String(process.env.BROADCAST_DELIVERY_UNDELIVERED_TAG || '').trim();
  return fromEnv || DEFAULT_UNDELIVERED_TAG;
}

function openedTagName() {
  const fromEnv = String(process.env.BROADCAST_DELIVERY_OPENED_TAG || '').trim();
  return fromEnv || DEFAULT_OPENED_TAG;
}

function clickedTagName() {
  const fromEnv = String(process.env.BROADCAST_DELIVERY_CLICKED_TAG || '').trim();
  return fromEnv || DEFAULT_CLICKED_TAG;
}

async function resolveTagIdByName(wanted) {
  const name = String(wanted || '').trim();
  if (!name) return null;
  if (tagIdCache.has(name)) return tagIdCache.get(name);

  const encryptionKey = getEncryptionKey();
  const encryptedDb = require('./encryptedDatabaseService');
  const tables = await encryptedDb.getData('user_tables', {});
  const table = [...(tables || [])]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .find((t) => SYSTEM_TAG_TABLE_NAMES.includes(String(t.name || '').trim()));
  if (!table) {
    logger.warn('[BroadcastDeliveryTag] таблица «Теги клиентов» не найдена');
    return null;
  }

  const cols = await encryptedDb.getData('user_columns', { table_id: table.id });
  const nameCol = (cols || []).find((c) => c.options?.purpose === 'userTags')
    || (cols || []).find((c) => c.name === 'Название')
    || (cols || []).find((c) => c.name === 'Список тегов')
    || (cols || []).find((c) => c.type === 'text');
  if (!nameCol) {
    logger.warn('[BroadcastDeliveryTag] колонка названия тега не найдена');
    return null;
  }

  const { rows } = await db.getQuery()(
    `SELECT r.id,
       CASE WHEN cv.value_encrypted IS NULL THEN NULL ELSE decrypt_text(cv.value_encrypted, $2) END AS name
     FROM user_rows r
     LEFT JOIN user_cell_values cv ON cv.row_id = r.id AND cv.column_id = $3
     WHERE r.table_id = $1`,
    [table.id, encryptionKey, nameCol.id]
  );

  // При дублях имени — тег с наибольшим числом связей (уже присвоенный)
  const matches = [];
  for (const row of rows) {
    if (String(row.name || '').trim() !== name) continue;
    const id = Number(row.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    matches.push(id);
  }

  let tagId = null;
  if (matches.length === 1) {
    tagId = matches[0];
  } else if (matches.length > 1) {
    const { rows: counts } = await db.getQuery()(
      `SELECT tag_id, COUNT(*)::int AS n
       FROM user_tag_links
       WHERE tag_id = ANY($1::int[])
       GROUP BY tag_id`,
      [matches]
    );
    const byId = new Map(counts.map((r) => [Number(r.tag_id), Number(r.n) || 0]));
    tagId = [...matches].sort((a, b) => (byId.get(b) || 0) - (byId.get(a) || 0) || a - b)[0];
    logger.warn(
      `[BroadcastDeliveryTag] дубль имени «${name}»: ids=${matches.join(',')} → используем ${tagId}`
    );
  }

  if (!tagId) {
    try {
      const { rows: created } = await db.getQuery()(
        'INSERT INTO user_rows (table_id) VALUES ($1) RETURNING id',
        [table.id]
      );
      tagId = Number(created[0]?.id);
      if (tagId) {
        await db.getQuery()(
          `INSERT INTO user_cell_values (row_id, column_id, value_encrypted)
           VALUES ($1, $2, encrypt_text($3, $4))`,
          [tagId, nameCol.id, name, encryptionKey]
        );
        logger.info(`[BroadcastDeliveryTag] создан тег «${name}» id=${tagId}`);
      }
    } catch (err) {
      logger.warn(`[BroadcastDeliveryTag] не удалось создать тег «${name}»: ${err.message}`);
      return null;
    }
  }

  if (!Number.isInteger(tagId) || tagId <= 0) return null;
  tagIdCache.set(name, tagId);
  return tagId;
}

async function resolveDeliveryTagId() {
  return resolveTagIdByName(deliveryTagName());
}

async function resolveUndeliveredTagId() {
  return resolveTagIdByName(undeliveredTagName());
}

async function resolveOpenedTagId() {
  return resolveTagIdByName(openedTagName());
}

async function resolveClickedTagId() {
  return resolveTagIdByName(clickedTagName());
}

function notifyTags(uid) {
  try {
    require('../wsHub').broadcastTagsUpdate(null, uid);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] broadcastTagsUpdate: ${err.message}`);
  }
}

async function linkTag(uid, tagId) {
  await db.getQuery()(
    `INSERT INTO user_tag_links (user_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [uid, tagId]
  );
}

async function unlinkTag(uid, tagId) {
  const { rowCount } = await db.getQuery()(
    'DELETE FROM user_tag_links WHERE user_id = $1 AND tag_id = $2',
    [uid, tagId]
  );
  return Number(rowCount) > 0;
}

/**
 * Успешная доставка: тег успеха + снять «Не доставлено».
 */
async function applySuccessfulDeliveryTag(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return { tag: null, tagId: null };

  const tagName = deliveryTagName();
  let tagId;
  try {
    tagId = await resolveDeliveryTagId();
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] resolve success failed: ${err.message}`);
    return { tag: null, tagId: null };
  }
  if (!tagId) return { tag: tagName, tagId: null };

  try {
    const undeliveredId = await resolveUndeliveredTagId();
    if (undeliveredId) await unlinkTag(uid, undeliveredId);
    await linkTag(uid, tagId);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] link success failed user=${uid}: ${err.message}`);
    return { tag: tagName, tagId: null };
  }

  notifyTags(uid);
  return { tag: tagName, tagId };
}

/**
 * Bounce: снять успех + поставить «Не доставлено».
 */
async function applyUndeliveredDeliveryTag(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { tag: null, tagId: null };
  }

  const tagName = undeliveredTagName();
  let tagId;
  try {
    tagId = await resolveUndeliveredTagId();
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] resolve undelivered failed: ${err.message}`);
    return { tag: null, tagId: null };
  }
  if (!tagId) return { tag: tagName, tagId: null };

  try {
    const successId = await resolveDeliveryTagId();
    if (successId) await unlinkTag(uid, successId);
    await linkTag(uid, tagId);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] link undelivered failed user=${uid}: ${err.message}`);
    return { tag: tagName, tagId: null };
  }

  notifyTags(uid);
  return { tag: tagName, tagId };
}

/**
 * Additive: тег «Открытия» при первом/любом open pixel.
 */
async function applyOpenedDeliveryTag(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return { tag: null, tagId: null };
  const tagName = openedTagName();
  let tagId;
  try {
    tagId = await resolveOpenedTagId();
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] resolve opened failed: ${err.message}`);
    return { tag: null, tagId: null };
  }
  if (!tagId) return { tag: tagName, tagId: null };
  try {
    await linkTag(uid, tagId);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] link opened failed user=${uid}: ${err.message}`);
    return { tag: tagName, tagId: null };
  }
  notifyTags(uid);
  return { tag: tagName, tagId };
}

/**
 * Additive: тег «Клики» (+ «Открытия», клик подразумевает интерес).
 */
async function applyClickedDeliveryTag(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return { tag: null, tagId: null };
  const tagName = clickedTagName();
  let tagId;
  try {
    tagId = await resolveClickedTagId();
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] resolve clicked failed: ${err.message}`);
    return { tag: null, tagId: null };
  }
  if (!tagId) return { tag: tagName, tagId: null };
  try {
    await linkTag(uid, tagId);
    // Клик без open pixel всё равно отмечает интерес к письму.
    await applyOpenedDeliveryTag(uid);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] link clicked failed user=${uid}: ${err.message}`);
    return { tag: tagName, tagId: null };
  }
  notifyTags(uid);
  return { tag: tagName, tagId };
}

/**
 * Разовый бэкфилл по уже известным доставкам/трекингу.
 * @returns {Promise<{ bounced:number, opened:number, clicked:number }>}
 */
async function backfillEngagementTagsFromHistory() {
  const stats = { bounced: 0, opened: 0, clicked: 0 };

  const { rows: bounced } = await db.getQuery()(
    `SELECT DISTINCT recipient_user_id
     FROM broadcast_deliveries
     WHERE status = 'bounced' AND recipient_user_id IS NOT NULL`
  );
  for (const r of bounced) {
    const uid = Number(r.recipient_user_id);
    if (!uid) continue;
    await applyUndeliveredDeliveryTag(uid);
    stats.bounced += 1;
  }

  const { rows: opened } = await db.getQuery()(
    `SELECT DISTINCT recipient_user_id
     FROM broadcast_email_tracking
     WHERE open_count > 0 AND recipient_user_id IS NOT NULL`
  );
  for (const r of opened) {
    const uid = Number(r.recipient_user_id);
    if (!uid) continue;
    await applyOpenedDeliveryTag(uid);
    stats.opened += 1;
  }

  const { rows: clicked } = await db.getQuery()(
    `SELECT DISTINCT recipient_user_id
     FROM broadcast_email_tracking
     WHERE click_count > 0 AND recipient_user_id IS NOT NULL`
  );
  for (const r of clicked) {
    const uid = Number(r.recipient_user_id);
    if (!uid) continue;
    await applyClickedDeliveryTag(uid);
    stats.clicked += 1;
  }

  logger.info(
    `[BroadcastDeliveryTag] backfill done bounced=${stats.bounced} opened=${stats.opened} clicked=${stats.clicked}`
  );
  return stats;
}

/**
 * Снимает тег успешной доставки (после bounce / отмены доставки).
 * @returns {Promise<{ tag: string|null, tagId: number|null, removed: boolean }>}
 */
async function removeSuccessfulDeliveryTag(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { tag: null, tagId: null, removed: false };
  }

  const tagName = deliveryTagName();
  let tagId;
  try {
    tagId = await resolveDeliveryTagId();
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] resolve failed on remove: ${err.message}`);
    return { tag: null, tagId: null, removed: false };
  }
  if (!tagId) return { tag: tagName, tagId: null, removed: false };

  let removed = false;
  try {
    removed = await unlinkTag(uid, tagId);
  } catch (err) {
    logger.warn(`[BroadcastDeliveryTag] unlink success failed user=${uid}: ${err.message}`);
    return { tag: tagName, tagId, removed: false };
  }

  if (removed) notifyTags(uid);
  return { tag: tagName, tagId, removed };
}

module.exports = {
  DEFAULT_DELIVERY_TAG,
  DEFAULT_UNDELIVERED_TAG,
  DEFAULT_OPENED_TAG,
  DEFAULT_CLICKED_TAG,
  deliveryTagName,
  undeliveredTagName,
  openedTagName,
  clickedTagName,
  resolveTagIdByName,
  resolveDeliveryTagId,
  resolveUndeliveredTagId,
  resolveOpenedTagId,
  resolveClickedTagId,
  applySuccessfulDeliveryTag,
  applyUndeliveredDeliveryTag,
  applyOpenedDeliveryTag,
  applyClickedDeliveryTag,
  backfillEngagementTagsFromHistory,
  removeSuccessfulDeliveryTag
};
