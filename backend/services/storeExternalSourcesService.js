/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Внешние витрины магазина (TZ_STORE_EXTERNAL_SOURCES, этап 1):
 * подключённый DLE-магазин отдаёт публичный каталог, карточки показываются на /store
 * с переходом на исходный магазин. Локально товары не копируются в store_products.
 */

const db = require('../db');
const logger = require('../utils/logger');
const { safeFetchText, assertSafeUrl } = require('../utils/safeHttpFetch');

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;
const FETCH_MAX_BYTES = 2 * 1024 * 1024;
const MAX_CACHED_PRODUCTS = 500;
const MAX_SELECTED_IDS = 500;
const SELECTION_MODES = ['all', 'selected'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Параллельные загрузки одного источника склеиваются в одну */
const inflight = new Map();

function q() {
  return db.getQuery();
}

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function hostOf(baseUrl) {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return String(baseUrl || '');
  }
}

function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

function toBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/**
 * Адрес источника → origin (https, без пути и query).
 * Запрещает собственный домен, чтобы не подключить самого себя.
 */
function normalizeBaseUrl(raw, { ownHost = null } = {}) {
  let parsed;
  try {
    parsed = new URL(String(raw || '').trim());
  } catch {
    throw httpError(400, 'Укажите адрес магазина, например https://hb3-accelerator.com', 'INVALID_URL');
  }
  if (parsed.protocol !== 'https:') {
    throw httpError(400, 'Адрес магазина должен начинаться с https://', 'INVALID_URL');
  }
  try {
    assertSafeUrl(parsed.toString());
  } catch (error) {
    throw httpError(400, `Этот адрес нельзя подключить: ${error.message}`, 'UNSAFE_URL');
  }
  if (ownHost && parsed.host.toLowerCase() === String(ownHost).toLowerCase()) {
    throw httpError(400, 'Нельзя подключить собственный магазин', 'OWN_STORE');
  }
  return parsed.origin;
}

/** Относительный путь медиа (`/v/abc`) → абсолютный http(s) URL относительно источника */
function absoluteUrl(baseUrl, value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text, baseUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Карточка из ответа источника → публичный вид для витрины принимающей ОС */
function normalizeSourceProduct(source, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const productId = String(raw.id || '').trim();
  const title = String(raw.title || '').trim();
  if (!productId || !title) return null;
  const base = source.base_url;
  const priceUnits = /^\d+$/.test(String(raw.price_units || '')) ? String(raw.price_units) : '0';
  const decimals = Number(raw.pay_token_decimals);
  const media = (Array.isArray(raw.media) ? raw.media : [])
    .map((m) => ({
      sort_order: Number(m?.sort_order || 0),
      media_type: m?.media_type === 'video' ? 'video' : (m?.media_type === 'image' ? 'image' : null),
      file_name: m?.file_name ? String(m.file_name).slice(0, 200) : null,
      url: absoluteUrl(base, m?.url),
    }))
    .filter((m) => m.url)
    .sort((a, b) => a.sort_order - b.sort_order);

  return {
    id: `ext:${source.id}:${productId}`,
    is_external: true,
    external_source_id: String(source.id),
    external_source_label: source.label || hostOf(base),
    external_base_url: base,
    external_product_id: productId,
    external_url: `${base}/store/${encodeURIComponent(productId)}`,
    title: title.slice(0, 300),
    summary: String(raw.summary || '').slice(0, 500),
    description: String(raw.description || '').slice(0, 2000),
    kind: raw.kind === 'service' ? 'service' : 'product',
    price_units: priceUnits,
    pay_token_symbol: String(raw.pay_token_symbol || '').slice(0, 32),
    pay_token_decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 18 ? decimals : 18,
    media,
    published: true,
    receipt_enabled: false,
    max_qty: 1,
    section_ids: [],
  };
}

/** Карточки источника, которые видны витрине (учёт режима «все / выбранные») */
function publicProductsOf(row, products) {
  const list = Array.isArray(products) ? products : [];
  const selected = row.selection_mode === 'selected'
    ? new Set((Array.isArray(row.selected_product_ids) ? row.selected_product_ids : []).map(String))
    : null;
  return list
    .filter((p) => !selected || selected.has(String(p.external_product_id)))
    .map((p) => ({
      ...p,
      external_source_id: String(row.id),
      external_source_label: row.label || hostOf(row.base_url),
    }));
}

function needsRefresh(row) {
  if (!row.last_attempt_at) return true;
  return Date.now() - new Date(row.last_attempt_at).getTime() > CACHE_TTL_MS;
}

/** Публичный каталог источника (без подмешивания его внешних карточек → нет рекурсии) */
async function fetchSourceCatalog(baseUrl) {
  const res = await safeFetchText(`${baseUrl}/api/store/catalog?include_external=0`, {
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: FETCH_MAX_BYTES,
    allowedContentTypes: ['application/json'],
    headers: { Accept: 'application/json' },
  });
  let data;
  try {
    data = JSON.parse(res.body || '');
  } catch {
    throw new Error('Источник вернул не JSON');
  }
  if (!Array.isArray(data?.products)) {
    throw new Error('В ответе источника нет списка products');
  }
  return data.products;
}

/** Загрузка каталога с сохранением снимка или текста ошибки. Параллельные вызовы склеиваются. */
function refreshSource(row) {
  const key = String(row.id);
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    await q()(`UPDATE store_external_sources SET last_attempt_at = NOW() WHERE id = $1`, [row.id]);
    try {
      const raw = await fetchSourceCatalog(row.base_url);
      const products = raw
        .map((item) => normalizeSourceProduct(row, item))
        .filter(Boolean)
        .slice(0, MAX_CACHED_PRODUCTS);
      await q()(
        `UPDATE store_external_sources
         SET cached_products = $2::jsonb, last_synced_at = NOW(), last_error = NULL, updated_at = NOW()
         WHERE id = $1`,
        [row.id, JSON.stringify(products)]
      );
      return { ok: true, products };
    } catch (error) {
      const message = String(error?.message || error).slice(0, 500);
      await q()(
        `UPDATE store_external_sources SET last_error = $2, updated_at = NOW() WHERE id = $1`,
        [row.id, message]
      );
      logger.warn('[store-external] sync failed', row.base_url, message);
      return { ok: false, error: message };
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

/**
 * Карточки включённых источников для публичного /api/store/catalog.
 * Если кэш устарел — отдаём текущий снимок сразу и обновляем в фоне (витрина не ждёт источник).
 */
async function listPublicExternalProducts() {
  const { rows } = await q()(
    `SELECT * FROM store_external_sources WHERE enabled = TRUE ORDER BY created_at ASC`
  );
  const out = [];
  for (const row of rows) {
    if (needsRefresh(row)) {
      refreshSource(row).catch(() => {});
    }
    out.push(...publicProductsOf(row, row.cached_products));
  }
  return out;
}

/** Вид для экрана редактора: настройки + список карточек источника для выбора */
function editorShape(row) {
  const cached = Array.isArray(row.cached_products) ? row.cached_products : [];
  return {
    id: row.id,
    base_url: row.base_url,
    label: row.label || '',
    enabled: Boolean(row.enabled),
    selection_mode: row.selection_mode,
    selected_product_ids: Array.isArray(row.selected_product_ids)
      ? row.selected_product_ids.map(String)
      : [],
    last_attempt_at: row.last_attempt_at || null,
    last_synced_at: row.last_synced_at || null,
    last_error: row.last_error || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    available_products: cached.map((p) => ({
      id: p.external_product_id,
      title: p.title,
      price_units: p.price_units,
      pay_token_symbol: p.pay_token_symbol,
      pay_token_decimals: p.pay_token_decimals,
      cover_url: p.media?.[0]?.url || null,
    })),
  };
}

async function loadSourceOr404(id) {
  if (!isUuid(id)) {
    throw httpError(404, 'Подключение не найдено', 'SOURCE_NOT_FOUND');
  }
  const { rows } = await q()(`SELECT * FROM store_external_sources WHERE id = $1`, [id]);
  if (!rows[0]) {
    throw httpError(404, 'Подключение не найдено', 'SOURCE_NOT_FOUND');
  }
  return rows[0];
}

async function listSourcesForEditor() {
  const { rows } = await q()(`SELECT * FROM store_external_sources ORDER BY created_at ASC`);
  return rows.map(editorShape);
}

async function createSource(payload = {}, { ownHost = null } = {}) {
  const baseUrl = normalizeBaseUrl(payload.base_url, { ownHost });
  const label = String(payload.label || '').trim().slice(0, 120) || hostOf(baseUrl);
  let row;
  try {
    const { rows } = await q()(
      `INSERT INTO store_external_sources (base_url, label) VALUES ($1, $2) RETURNING *`,
      [baseUrl, label]
    );
    row = rows[0];
  } catch (error) {
    if (error?.code === '23505') {
      throw httpError(409, 'Этот магазин уже подключён', 'SOURCE_EXISTS');
    }
    throw error;
  }
  // пробная загрузка; ошибка остаётся в last_error, подключение не откатываем
  await refreshSource(row);
  return editorShape(await loadSourceOr404(row.id));
}

function normalizeSelectedIds(raw) {
  if (!Array.isArray(raw)) {
    throw httpError(400, 'selected_product_ids должен быть массивом', 'INVALID_SELECTION');
  }
  const ids = [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))];
  return ids.slice(0, MAX_SELECTED_IDS);
}

async function updateSource(id, payload = {}) {
  const current = await loadSourceOr404(id);
  const label = payload.label !== undefined
    ? (String(payload.label || '').trim().slice(0, 120) || hostOf(current.base_url))
    : current.label;
  const enabled = payload.enabled !== undefined ? toBool(payload.enabled) : Boolean(current.enabled);

  let mode = current.selection_mode;
  if (payload.selection_mode !== undefined) {
    if (!SELECTION_MODES.includes(payload.selection_mode)) {
      throw httpError(400, 'selection_mode: all | selected', 'INVALID_MODE');
    }
    mode = payload.selection_mode;
  }
  const selected = payload.selected_product_ids !== undefined
    ? normalizeSelectedIds(payload.selected_product_ids)
    : (Array.isArray(current.selected_product_ids) ? current.selected_product_ids : []);

  const { rows } = await q()(
    `UPDATE store_external_sources
     SET label = $2, enabled = $3, selection_mode = $4, selected_product_ids = $5::jsonb, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id, label, enabled, mode, JSON.stringify(selected)]
  );
  return editorShape(rows[0]);
}

async function syncSource(id) {
  const row = await loadSourceOr404(id);
  const result = await refreshSource(row);
  if (!result.ok) {
    throw httpError(502, `Не удалось загрузить каталог: ${result.error}`, 'SOURCE_UNAVAILABLE');
  }
  return editorShape(await loadSourceOr404(id));
}

async function deleteSource(id) {
  if (!isUuid(id)) {
    throw httpError(404, 'Подключение не найдено', 'SOURCE_NOT_FOUND');
  }
  const { rows } = await q()(`DELETE FROM store_external_sources WHERE id = $1 RETURNING id`, [id]);
  if (!rows[0]) {
    throw httpError(404, 'Подключение не найдено', 'SOURCE_NOT_FOUND');
  }
  return { ok: true };
}

module.exports = {
  CACHE_TTL_MS,
  normalizeBaseUrl,
  absoluteUrl,
  normalizeSourceProduct,
  publicProductsOf,
  needsRefresh,
  editorShape,
  listSourcesForEditor,
  listPublicExternalProducts,
  createSource,
  updateSource,
  syncSource,
  deleteSource,
};
