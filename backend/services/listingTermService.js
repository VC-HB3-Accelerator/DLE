/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Срок размещения объявлений ленты (admin_pages_simple.listing_term_days):
 * 7 / 30 дней или бессрочно (0, только редактор). Срок идёт с момента публикации;
 * по истечении объявление уходит в черновики (фоновая задача ниже).
 */

const db = require('../db');
const logger = require('../utils/logger');
const feedCache = require('./feedCacheService');

const LISTING_TERM_DAYS = Object.freeze([7, 30]);
const LISTING_TERM_PERMANENT = 0;
const DEFAULT_LISTING_TERM_DAYS = 7;

const { EXPIRE_INTERVAL_MS } = require('./heavyJobsWindows');
const EXPIRE_FIRST_RUN_MS = 60 * 1000;
const EXPIRE_BATCH_SIZE = Number(process.env.LISTING_EXPIRE_BATCH_SIZE || 2000);
/** За один проход — не больше batch × N, остальное в следующий: не держим БД минутами. */
const EXPIRE_MAX_BATCHES = Number(process.env.LISTING_EXPIRE_MAX_BATCHES || 25);

function termError(message, status) {
  const err = new Error(message);
  err.status = status;
  err.expose = status < 500;
  return err;
}

/**
 * Значение срока из запроса: 7 / 30 / 0 ('permanent' — бессрочно).
 * @returns {number|undefined} undefined — поле не передано
 */
function parseListingTerm(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (String(raw).trim().toLowerCase() === 'permanent') return LISTING_TERM_PERMANENT;
  const days = Number(raw);
  if (days === LISTING_TERM_PERMANENT || LISTING_TERM_DAYS.includes(days)) return days;
  throw termError('Срок размещения: 7 дней, 30 дней или бессрочно', 400);
}

/**
 * Срок с проверкой прав: бессрочно выставляет только редактор;
 * автор может сохранить уже выставленное редактором бессрочное размещение.
 */
function resolveListingTerm(raw, { canSetPermanent = false, current } = {}) {
  const days = parseListingTerm(raw);
  if (
    days === LISTING_TERM_PERMANENT
    && !canSetPermanent
    && Number(current) !== LISTING_TERM_PERMANENT
  ) {
    throw termError('Бессрочное размещение доступно только редакторам', 403);
  }
  return days;
}

/** Конец срока от «сейчас»; срок только у объявлений ленты (публичные, show_in_blog). */
function publishedUntilSql(daysExpr) {
  return `CASE WHEN visibility = 'public' AND show_in_blog = TRUE AND ${daysExpr} > 0
    THEN NOW() + make_interval(days => (${daysExpr})::int) ELSE NULL END`;
}

/** Запустить срок заново (публикация / одобрение / смена срока у опубликованного). */
async function startListingTerm(pageId) {
  const { rows } = await db.getQuery()(
    `UPDATE admin_pages_simple
     SET published_until = ${publishedUntilSql('listing_term_days')},
         expired_at = NULL,
         listing_fresh_at = NOW()
     WHERE id = $1
     RETURNING listing_term_days, published_until, expired_at, listing_fresh_at`,
    [pageId]
  );
  return rows[0] || {};
}

/** Истёкшие объявления → черновики; кэши ленты сбрасываются. */
async function expireDueListings({ batchSize = EXPIRE_BATCH_SIZE, maxBatches = EXPIRE_MAX_BATCHES } = {}) {
  let total = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const { rows } = await db.getQuery()(
      `UPDATE admin_pages_simple p
       SET status = 'draft', expired_at = NOW(), updated_at = NOW()
       WHERE p.id IN (
         SELECT id FROM admin_pages_simple
         WHERE status = 'published' AND published_until IS NOT NULL AND published_until <= NOW()
         ORDER BY published_until
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING p.id`,
      [batchSize]
    );
    if (!rows.length) break;
    total += rows.length;
    await feedCache.invalidateFeedCaches('listing_term_expire');
    if (rows.length < batchSize) break;
  }
  return total;
}

let expireTimer = null;
let expireRunning = false;

async function runExpireOnce() {
  if (expireRunning) return;
  expireRunning = true;
  try {
    const n = await expireDueListings();
    if (n) logger.info(`[listingTerm] срок истёк → черновики: ${n}`);
  } catch (e) {
    logger.error(`[listingTerm] expire: ${e.message}`);
  } finally {
    expireRunning = false;
  }
}

function startExpiryScheduler() {
  if (expireTimer) return;
  setTimeout(runExpireOnce, EXPIRE_FIRST_RUN_MS).unref();
  expireTimer = setInterval(runExpireOnce, EXPIRE_INTERVAL_MS);
  expireTimer.unref();
}

module.exports = {
  LISTING_TERM_DAYS,
  LISTING_TERM_PERMANENT,
  DEFAULT_LISTING_TERM_DAYS,
  parseListingTerm,
  resolveListingTerm,
  publishedUntilSql,
  startListingTerm,
  expireDueListings,
  startExpiryScheduler,
};
