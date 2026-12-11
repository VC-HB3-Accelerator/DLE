/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Контракт кэша ленты/каталога (TZ_FEED_CACHE_COLD_START):
 * L1 SWR в RAM + L2 Postgres. Канонические ключи, пространства имён, точечная инвалидация.
 * Like/comment сами по себе не сбрасывают состав ленты (sort=popular может быть stale до TTL).
 */

const db = require('../db');
const logger = require('../utils/logger');
const { createSwrCache } = require('../utils/swrCache');
const { normalizeQueryForCache } = require('../utils/cacheKeyUtils');

const NS = Object.freeze({
  FEED_PAGE: 'feed:page',
  FEED_COUNT: 'feed:count',
  CATALOG_FILTERS: 'catalog:filters',
  CATALOG_AVAILABLE: 'catalog:available',
  CATALOG_CAROUSELS: 'catalog:carousels',
});

const TTL_MS = Number(process.env.BLOG_ALL_CACHE_TTL_MS || 300000);
const L2_TTL_MS = Number(process.env.FEED_CACHE_L2_TTL_MS || Math.max(TTL_MS, 300000));
const L2_ENABLED = process.env.FEED_CACHE_L2 !== '0';

const FEED_PAGE_OMIT = [
  'limit', 'offset', 'cursor',
  'gclid', 'fbclid', 'yclid', 'mc_cid', 'mc_eid', '_ga',
];

const ALL_NS = Object.values(NS);

const l1 = {
  [NS.FEED_PAGE]: createSwrCache({ ttlMs: TTL_MS, maxEntries: 500 }),
  [NS.FEED_COUNT]: createSwrCache({ ttlMs: TTL_MS, maxEntries: 500 }),
  [NS.CATALOG_FILTERS]: createSwrCache({ ttlMs: TTL_MS, maxEntries: 100 }),
  [NS.CATALOG_AVAILABLE]: createSwrCache({ ttlMs: TTL_MS, maxEntries: 500 }),
  [NS.CATALOG_CAROUSELS]: createSwrCache({ ttlMs: TTL_MS, maxEntries: 24 }),
};

const metrics = {
  hit_l1: 0,
  hit_l2: 0,
  miss: 0,
  compute_ms_sum: 0,
  compute_n: 0,
};

function authSegment(req) {
  return req?.session?.authenticated ? 'u' : 'g';
}

/**
 * Канонический ключ порции ленты: facets + paging + sort + guest/auth.
 * Полные выборки без limit сюда не кладём.
 */
function canonicalFeedPageKey(req) {
  const q = req.query || {};
  const facets = normalizeQueryForCache(q, {
    omit: FEED_PAGE_OMIT,
    sectionAlias: true,
  });
  const paging = {
    limit: q.limit == null || q.limit === '' ? null : String(q.limit),
    cursor: Object.prototype.hasOwnProperty.call(q, 'cursor') ? String(q.cursor || 'start') : null,
    offset: Object.prototype.hasOwnProperty.call(q, 'cursor')
      ? null
      : (q.offset == null || q.offset === '' ? null : String(q.offset)),
    sort: q.sort ? String(q.sort) : null,
    filter: q.filter ? String(q.filter) : null,
  };
  return JSON.stringify({
    auth: authSegment(req),
    facets,
    paging,
  });
}

function canonicalFeedCountKey(countSql, params) {
  return JSON.stringify([countSql, params]);
}

function canonicalCatalogKey(parts) {
  return JSON.stringify(parts);
}

async function l2Get(ns, key) {
  if (!L2_ENABLED) return null;
  try {
    const { rows } = await db.getQuery()(
      `SELECT body FROM feed_response_cache
       WHERE cache_ns = $1 AND cache_key = $2 AND expires_at > NOW()
       LIMIT 1`,
      [ns, key]
    );
    return rows[0]?.body ?? null;
  } catch (e) {
    if (e.code === '42P01') return null;
    logger.warn(`[feedCache] L2 get ${ns}: ${e.message}`);
    return null;
  }
}

async function l2Set(ns, key, body) {
  if (!L2_ENABLED || body == null) return;
  try {
    const ttlSec = Math.max(1, Math.round(L2_TTL_MS / 1000));
    await db.getQuery()(
      `INSERT INTO feed_response_cache (cache_ns, cache_key, body, expires_at)
       VALUES ($1, $2, $3, NOW() + ($4::text || ' seconds')::interval)
       ON CONFLICT (cache_ns, cache_key) DO UPDATE
         SET body = EXCLUDED.body,
             created_at = NOW(),
             expires_at = EXCLUDED.expires_at`,
      [ns, key, String(body), String(ttlSec)]
    );
  } catch (e) {
    if (e.code === '42P01') return;
    logger.warn(`[feedCache] L2 set ${ns}: ${e.message}`);
  }
}

async function l2DeleteNs(namespaces) {
  if (!L2_ENABLED) return;
  const list = Array.isArray(namespaces) ? namespaces : [namespaces];
  try {
    await db.getQuery()(
      `DELETE FROM feed_response_cache WHERE cache_ns = ANY($1::text[])`,
      [list]
    );
  } catch (e) {
    if (e.code === '42P01') return;
    logger.warn(`[feedCache] L2 delete: ${e.message}`);
  }
}

/**
 * L1 → L2 → compute. compute возвращает строку JSON.
 */
async function getCachedJson(ns, key, compute) {
  const cache = l1[ns];
  if (!cache) throw new Error(`unknown feed cache ns: ${ns}`);

  let factoryRan = false;
  const t0 = Date.now();
  const body = await cache.get(key, async () => {
    factoryRan = true;
    const l2 = await l2Get(ns, key);
    if (l2 != null) {
      metrics.hit_l2 += 1;
      logger.info(`[feedCache] hit_l2 ns=${ns}`);
      return l2;
    }
    metrics.miss += 1;
    const started = Date.now();
    const fresh = await compute();
    const ms = Date.now() - started;
    metrics.compute_ms_sum += ms;
    metrics.compute_n += 1;
    logger.info(`[feedCache] miss ns=${ns} compute_ms=${ms}`);
    await l2Set(ns, key, fresh);
    return fresh;
  });
  if (!factoryRan) metrics.hit_l1 += 1;
  const totalMs = Date.now() - t0;
  if (totalMs > 2000 || factoryRan) {
    logger.info(`[feedCache] ns=${ns} factory=${factoryRan} total_ms=${totalMs}`);
  }
  return body;
}

function invalidateL1(namespaces) {
  const list = namespaces == null ? ALL_NS : (Array.isArray(namespaces) ? namespaces : [namespaces]);
  for (const ns of list) {
    l1[ns]?.invalidate();
  }
}

const COALESCE_MS = Math.max(
  5_000,
  Number(process.env.FEED_CACHE_INVALIDATE_COALESCE_MS) || 60_000
);

let coalesceTimer = null;
let coalesceReason = null;
let coalesceDirtyAt = 0;
let lastFlushAt = 0;
let flushChain = Promise.resolve();

async function flushInvalidateFeedCaches(reason = 'event') {
  if (coalesceTimer) {
    clearTimeout(coalesceTimer);
    coalesceTimer = null;
  }
  coalesceReason = null;
  coalesceDirtyAt = 0;
  lastFlushAt = Date.now();
  invalidateL1(ALL_NS);
  await l2DeleteNs(ALL_NS);
  logger.info(`[feedCache] invalidate reason=${reason}`);
}

/**
 * Publish / attrs / pins / term / delete — не likes/comments.
 * Сразу (одиночные правки UI). Для bulk — scheduleInvalidateFeedCaches.
 */
async function invalidateFeedCaches(reason = 'event') {
  flushChain = flushChain.then(
    () => flushInvalidateFeedCaches(reason),
    () => flushInvalidateFeedCaches(reason)
  );
  return flushChain;
}

/**
 * Схлопывает шквал сбросов (bulk publish) в один flush раз в COALESCE_MS.
 * Иначе каждый батч → cold catalog SQL → диск/CPU в ноль.
 */
function scheduleInvalidateFeedCaches(reason = 'event') {
  coalesceReason = reason || coalesceReason || 'event';
  if (!coalesceDirtyAt) coalesceDirtyAt = Date.now();
  if (coalesceTimer) return;
  const sinceFlush = Date.now() - lastFlushAt;
  const wait = sinceFlush >= COALESCE_MS ? 0 : COALESCE_MS - sinceFlush;
  coalesceTimer = setTimeout(() => {
    coalesceTimer = null;
    const r = coalesceReason || reason;
    flushChain = flushChain.then(
      () => flushInvalidateFeedCaches(r),
      () => flushInvalidateFeedCaches(r)
    );
  }, wait);
}

/** Дождаться отложенного сброса (конец bulk-job). */
async function flushPendingFeedCacheInvalidation(reason = 'coalesce_flush') {
  const r = coalesceReason || reason;
  if (!coalesceDirtyAt && !coalesceTimer) return null;
  flushChain = flushChain.then(
    () => flushInvalidateFeedCaches(r),
    () => flushInvalidateFeedCaches(r)
  );
  return flushChain;
}

function getMetrics() {
  return {
    ...metrics,
    compute_ms_avg: metrics.compute_n
      ? Math.round(metrics.compute_ms_sum / metrics.compute_n)
      : 0,
    ttl_ms: TTL_MS,
    l2_ttl_ms: L2_TTL_MS,
    l2_enabled: L2_ENABLED,
  };
}

function getCountCache() {
  return l1[NS.FEED_COUNT];
}

module.exports = {
  NS,
  TTL_MS,
  COALESCE_MS,
  authSegment,
  canonicalFeedPageKey,
  canonicalFeedCountKey,
  canonicalCatalogKey,
  getCachedJson,
  getCountCache,
  invalidateFeedCaches,
  scheduleInvalidateFeedCaches,
  flushInvalidateFeedCaches,
  flushPendingFeedCacheInvalidation,
  invalidateL1,
  getMetrics,
};
