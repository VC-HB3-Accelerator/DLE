/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Выкладка карточки. Только отдельное согласие. Капслок не согласие.
 * published у магазина — только отсюда. Модерацию ленты не обходим.
 * Полноту проверяем по записи в базе: описание из запроса клиента не в счёт.
 */

const cardBrief = require('./orchCardBrief');
const ownerGuard = require('./orchOwnerGuard');

function fail(code, message, status = 400, extra = {}) {
  const error = new Error(message);
  error.status = status;
  error.expose = status < 500;
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function readyOrAsk(brief) {
  const report = cardBrief.validate(brief, { intent: 'ready' });
  if (!report.ok) {
    throw fail('CARD_BRIEF_INCOMPLETE', 'До выкладки пустые обязательные — вопросы.', 400, {
      questions: report.questions,
      brief: report.brief,
    });
  }
  return report;
}

function parseSettings(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function listingPhotoCount(row) {
  const photos = parseSettings(row?.settings)?.listing_media?.photos;
  const inSettings = Array.isArray(photos) ? photos.filter(Boolean).length : 0;
  return Math.max(inSettings, Number(row?.attached_photos) || 0);
}

function briefFromListing(row) {
  const brief = cardBrief.emptyBrief({ kind: 'listing', owner_user_id: row?.owner_user_id });
  brief.title = String(row?.title || '');
  brief.excerpt = String(row?.summary || '');
  brief.catalog = {
    section: row?.catalog_section_id ? String(row.catalog_section_id) : null,
    attrs: {},
  };
  brief.media = { ...brief.media, photo_count: listingPhotoCount(row) || null };
  return brief;
}

function briefFromProduct(row) {
  const brief = cardBrief.emptyBrief({ kind: 'store', owner_user_id: row?.owner_user_id });
  brief.title = String(row?.title || '');
  brief.excerpt = String(row?.summary || '');
  brief.store = {
    ...brief.store,
    price_units: row?.price_units == null ? null : String(row.price_units).split('.')[0],
    pay_token_address: row?.pay_token_address || null,
  };
  return brief;
}

async function loadListing(pageId, hooks) {
  if (hooks.loadListing) return hooks.loadListing(pageId);
  const db = require('../db');
  const { rows } = await db.getQuery()(
    `SELECT p.id, p.owner_user_id, p.status, p.title, p.summary, p.catalog_section_id, p.settings,
            (SELECT COUNT(*)::int FROM content_media cm
              WHERE cm.page_id = p.id AND cm.mime_type LIKE 'image/%') AS attached_photos
     FROM admin_pages_simple p
     WHERE p.id = $1
     LIMIT 1`,
    [pageId]
  );
  return rows[0] || null;
}

async function loadProduct(productId, hooks) {
  if (hooks.loadProduct) return hooks.loadProduct(productId);
  const db = require('../db');
  let rows;
  try {
    ({ rows } = await db.getQuery()(
      `SELECT id, created_by, published, moderation_status, title, summary, price_units, pay_token_address
       FROM store_products WHERE id = $1 LIMIT 1`,
      [productId]
    ));
  } catch (error) {
    if (error.code === '22P02') return null;
    throw error;
  }
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    owner_user_id: row.created_by,
  };
}

async function publishListing({ pageId, ownerUserId, canPublishDirectly }, hooks = {}) {
  const page = await loadListing(pageId, hooks);
  ownerGuard.assertOwned(
    { owner_user_id: page?.owner_user_id },
    ownerUserId,
    'Карточка не найдена'
  );
  readyOrAsk(briefFromListing(page));
  const status = canPublishDirectly ? 'published' : 'pending';
  if (hooks.publishListing) {
    return hooks.publishListing({
      page_id: pageId,
      owner_user_id: ownerUserId,
      status,
      published: status === 'published',
    });
  }
  const db = require('../db');
  const { rows } = await db.getQuery()(
    `UPDATE admin_pages_simple
     SET status = $2, updated_at = NOW()
     WHERE id = $1 AND owner_user_id = $3
     RETURNING id, status, owner_user_id`,
    [pageId, status, ownerUserId]
  );
  if (!rows[0]) throw fail('NOT_FOUND', 'Карточка не найдена', 404);
  return {
    page_id: rows[0].id,
    status: rows[0].status,
    published: rows[0].status === 'published',
    owner_user_id: rows[0].owner_user_id,
  };
}

async function publishStore({ productId, ownerUserId, canPublishDirectly }, hooks = {}) {
  const product = await loadProduct(productId, hooks);
  ownerGuard.assertOwned(
    { owner_user_id: product?.owner_user_id || product?.created_by },
    ownerUserId,
    'Карточка не найдена'
  );
  readyOrAsk(briefFromProduct({
    ...product,
    owner_user_id: product.owner_user_id || product.created_by,
  }));
  const published = Boolean(canPublishDirectly);
  const status = published ? 'published' : 'pending';
  if (hooks.publishProduct) {
    return hooks.publishProduct({
      product_id: productId,
      owner_user_id: ownerUserId,
      published,
      moderation_status: status,
    });
  }
  const db = require('../db');
  const { rows } = await db.getQuery()(
    `UPDATE store_products
     SET published = $2,
         moderation_status = $3,
         submitted_at = COALESCE(submitted_at, NOW()),
         updated_at = NOW()
     WHERE id = $1 AND created_by = $4
     RETURNING id, published, moderation_status, created_by`,
    [productId, published, status, ownerUserId]
  );
  if (!rows[0]) throw fail('NOT_FOUND', 'Карточка не найдена', 404);
  return {
    product_id: rows[0].id,
    published: Boolean(rows[0].published),
    status: rows[0].moderation_status,
    owner_user_id: rows[0].created_by,
  };
}

async function publishCard({
  pageId = null,
  productId = null,
  ownerUserId,
  canPublishDirectly = false,
} = {}, hooks = {}) {
  if (productId) {
    return {
      tool: 'card.publish',
      kind: 'store',
      ...await publishStore({ productId, ownerUserId, canPublishDirectly }, hooks),
    };
  }
  if (pageId) {
    return {
      tool: 'card.publish',
      kind: 'listing',
      ...await publishListing({ pageId, ownerUserId, canPublishDirectly }, hooks),
    };
  }
  throw fail('CARD_ID_REQUIRED', 'Какую карточку выложить?');
}

module.exports = {
  publishCard,
  publishListing,
  publishStore,
  briefFromListing,
  briefFromProduct,
};
