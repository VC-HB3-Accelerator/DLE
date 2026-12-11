/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import api from '@/api/axios';

/* Справочник почти не меняется (и на сервере кэширован на 5 минут): на шагах ленты его просят
   несколько компонентов сразу и на каждом шаге — держим ответ в памяти. Ответ общий, не изменять. */
const FILTERS_TTL_MS = 5 * 60 * 1000;
const filtersCache = new Map();
const availableInflight = new Map();
const feedCarouselsInflight = new Map();

function paramsKey(params = {}) {
  return JSON.stringify(
    Object.entries(params)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => [k, String(v)])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

export function clearCatalogFiltersCache() {
  filtersCache.clear();
}

export function fetchCatalogFilters(params = {}) {
  const key = paramsKey(params);
  const hit = filtersCache.get(key);
  if (hit && Date.now() - hit.at < FILTERS_TTL_MS) return hit.promise;
  const promise = api.get('/catalog/filters', { params }).then(({ data }) => data);
  filtersCache.set(key, { at: Date.now(), promise });
  promise.catch(() => {
    if (filtersCache.get(key)?.promise === promise) filtersCache.delete(key);
  });
  return promise;
}

/** Значения шагов каскада, по которым есть объявления при текущем выборе; одинаковые запросы в полёте — один */
export function fetchCatalogAvailable(params = {}) {
  const key = paramsKey(params);
  const inflight = availableInflight.get(key);
  if (inflight) return inflight;
  const promise = api.get('/catalog/filters/available', { params })
    .then(({ data }) => data)
    .finally(() => availableInflight.delete(key));
  availableInflight.set(key, promise);
  return promise;
}

/** Стартовый экран ленты: разделы, типы по разделам — со счётчиками и обложками */
export function fetchFeedCarousels(params = {}) {
  const key = paramsKey(params);
  const inflight = feedCarouselsInflight.get(key);
  if (inflight) return inflight;
  // Полный ответ без section / sections_only — дорогой; короткий timeout, чтобы не держать UI/PG.
  const scoped = Boolean(params.section || params.sections_only);
  const promise = api
    .get('/catalog/feed-carousels', {
      params,
      timeout: scoped ? 20000 : 8000,
    })
    .then(({ data }) => data)
    .finally(() => feedCarouselsInflight.delete(key));
  feedCarouselsInflight.set(key, promise);
  return promise;
}

export async function fetchCatalogSections(params = {}) {
  const { data } = await api.get('/catalog/sections', { params });
  return data?.sections || [];
}

export async function fetchCatalogAdminTaxonomy() {
  const { data } = await api.get('/catalog/admin/taxonomy');
  return data;
}

export async function createCatalogSection(payload) {
  const { data } = await api.post('/catalog/admin/sections', payload);
  clearCatalogFiltersCache();
  return data;
}

export async function updateCatalogSection(id, payload) {
  const { data } = await api.put(`/catalog/admin/sections/${encodeURIComponent(id)}`, payload);
  clearCatalogFiltersCache();
  return data;
}

export async function deleteCatalogSection(id, { hard = false } = {}) {
  const { data } = await api.delete(`/catalog/admin/sections/${encodeURIComponent(id)}`, {
    params: hard ? { hard: 1 } : {},
  });
  clearCatalogFiltersCache();
  return data;
}

export const CATALOG_BRAND_KEY = 'Бренд';
export const CATALOG_OTHER_BRAND = 'Другой бренд';

export async function fetchBrandRequests() {
  const { data } = await api.get('/catalog/admin/brand-requests');
  return data;
}

export async function approveBrandRequest(payload) {
  const { data } = await api.post('/catalog/admin/brand-requests/approve', payload);
  clearCatalogFiltersCache();
  return data;
}

export async function rejectBrandRequest(payload) {
  const { data } = await api.post('/catalog/admin/brand-requests/reject', payload);
  return data;
}

/** Выбор фильтров на ленте/витрине: section + динамические ключи */
export function emptyCatalogSelection() {
  return { section: '' };
}

/**
 * Опции поля с учётом связей filter_links[parent][parentVal][child].
 * Если связь есть, а массив пуст — берём значения из filter_values[child].
 */
export function resolveCatalogOptions({
  key,
  filterKeys = [],
  filterValues = {},
  filterLinks = {},
  selection = {},
  fallbackOptions = [],
} = {}) {
  const keys = Array.isArray(filterKeys) ? filterKeys : [];
  const idx = keys.indexOf(key);
  if (idx > 0) {
    for (let i = idx - 1; i >= 0; i -= 1) {
      const parentKey = keys[i];
      const parentVal = selection?.[parentKey];
      const linked = filterLinks?.[parentKey]?.[parentVal]?.[key];
      if (Array.isArray(linked)) {
        const list = linked.length
          ? linked
          : (Array.isArray(filterValues?.[key]) ? filterValues[key] : []);
        return list.map((v) => (typeof v === 'object' ? v : { value: v, label: v }));
      }
    }
  }
  if (Array.isArray(fallbackOptions) && fallbackOptions.length) {
    return fallbackOptions.map((o) => (
      typeof o === 'object' ? o : { value: o, label: o }
    ));
  }
  const flat = filterValues?.[key];
  if (Array.isArray(flat)) return flat.map((v) => ({ value: v, label: v }));
  return [];
}

function catalogQueryReservedKeys(sectionParam = 'section') {
  return new Set([
    sectionParam, 'section', 'catalog_section', 'group', 'filter', 'page', 'q', 'sort',
    'only_used', 'scope', 'section_id', 'slug',
    'visibility', 'show_in_blog', 'showInBlog', 'owner', 'edit', 'subscribed', 'scroll',
    'programs', 'program', 'tab', 'job', 'add', 'copy', 'unsubscribed',
  ]);
}

/** Сравнение фасетов каталога (без служебных query-параметров). */
export function catalogSelectionsEqual(a = {}, b = {}) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (k === 'section') continue;
    if (String(a[k] || '') !== String(b[k] || '')) return false;
  }
  return String(a.section || '') === String(b.section || '');
}

/**
 * @param {object} query
 * @param {{ sectionParam?: string }} [opts] — для витрины магазина: `catalog_section` (не путать с store_sections)
 */
export function catalogSelectionFromQuery(query = {}, opts = {}) {
  const sectionParam = opts.sectionParam || 'section';
  const out = { section: '' };
  if (typeof query[sectionParam] === 'string' && query[sectionParam]) out.section = query[sectionParam];
  else if (typeof query.section === 'string' && query.section && sectionParam === 'section') out.section = query.section;
  else if (typeof query.group === 'string' && query.group) out.section = query.group;
  const reserved = catalogQueryReservedKeys(sectionParam);
  for (const [k, v] of Object.entries(query || {})) {
    if (reserved.has(k)) continue;
    if (/^utm_/i.test(k) || k === 'gclid' || k === 'fbclid' || k === 'yclid' || k === 'msclkid') continue;
    const val = Array.isArray(v) ? v[0] : v;
    if (typeof val === 'string' && val) out[k] = val;
  }
  return out;
}

function catalogSelectionFilledCount(selection = {}) {
  return Object.values(selection || {}).filter(Boolean).length;
}

/** F5: «Б/у» и др. со слэшем — через URLSearchParams, иначе router.query обрезает хвост. */
export function catalogSelectionFromSearch(search = '', opts = {}) {
  const raw = String(search || '');
  const q = raw.startsWith('?') ? raw.slice(1) : raw;
  if (!q) return emptyCatalogSelection();
  const query = {};
  for (const [key, value] of new URLSearchParams(q)) query[key] = value;
  return catalogSelectionFromQuery(query, opts);
}

/**
 * Полные фасеты из Vue Router + сырой location.search (после F5 router.query может быть обрезан).
 * @param {import('vue-router').RouteLocationNormalizedLoaded} route
 */
export function catalogSelectionFromRoute(route, opts = {}) {
  const fromRouter = catalogSelectionFromQuery(route?.query || {}, opts);
  if (typeof window === 'undefined') return fromRouter;
  const fromSearch = catalogSelectionFromSearch(window.location.search, opts);
  return catalogSelectionFilledCount(fromSearch) > catalogSelectionFilledCount(fromRouter)
    ? fromSearch
    : fromRouter;
}

/** Нормализовать query в адресе (encode «Б%2Fу» и т.п.) после восстановления фасетов. */
export function replaceRouteCatalogQuery(router, route, selection, opts = {}) {
  const fromRouter = catalogSelectionFromQuery(route?.query || {}, opts);
  const filled = catalogSelectionFilledCount;
  if (
    filled(selection) <= filled(fromRouter)
    && catalogSelectionsEqual(selection, fromRouter)
  ) {
    return;
  }
  const query = catalogSelectionToQuery(selection, { ...(route?.query || {}) }, opts);
  const loc = {
    name: opts.routeName ?? route.name,
    query,
  };
  if (opts.params !== undefined) loc.params = opts.params;
  else if (route.params && Object.keys(route.params).length) loc.params = route.params;
  router.replace(loc).catch(() => {});
}

export function catalogSelectionToQuery(selection = {}, base = {}, opts = {}) {
  const sectionParam = opts.sectionParam || 'section';
  const query = { ...base };
  const reserved = catalogQueryReservedKeys(sectionParam);
  delete query.group;
  delete query.category;
  delete query.condition;
  delete query.country;
  if (sectionParam !== 'section') delete query.section;
  for (const key of Object.keys(base || {})) {
    if (reserved.has(key)) continue;
    if (!(key in (selection || {})) || key === 'section') {
      if (key !== 'section') delete query[key];
    }
  }
  for (const [k, v] of Object.entries(selection || {})) {
    if (k === 'section') continue;
    if (v) query[k] = v;
    else delete query[k];
  }
  if (selection.section) query[sectionParam] = selection.section;
  else delete query[sectionParam];
  return query;
}

/** Каскад ленты → filters_json подписки (section + attrs). */
export function catalogSelectionToSubscribeFilters(selection = {}) {
  const section = String(selection?.section || '').trim() || null;
  const attrs = {};
  for (const [k, v] of Object.entries(selection || {})) {
    if (k === 'section') continue;
    const val = String(v || '').trim();
    /* «*» — «все» с шагов-плиток: подписку не сужает */
    if (val && val !== '*') attrs[k] = val;
  }
  return { section, attrs };
}

export function formatSubscribeFiltersLabel(filters = {}, wholeFeedLabel = 'Вся лента') {
  const parts = [];
  if (filters.section) parts.push(String(filters.section));
  for (const v of Object.values(filters.attrs || {})) {
    if (v) parts.push(String(v));
  }
  return parts.length ? parts.join(' · ') : wholeFeedLabel;
}

/** Payload сущности: раздел + attrs[{key,value}] */
export function catalogEntityPayloadFromEditor({ sectionId = null, attrs = [] } = {}) {
  return {
    catalog_section_id: sectionId || null,
    catalog_attrs: (attrs || [])
      .map((row, i) => ({
        key: String(row.key || '').trim(),
        value: String(row.value || '').trim(),
        sort_order: i,
      }))
      .filter((r) => r.key && r.value),
  };
}

export function editorStateFromCatalog(data = {}) {
  return {
    sectionId: data.catalog_section_id || data.catalog_section?.id || '',
    attrs: Array.isArray(data.catalog_attrs)
      ? data.catalog_attrs.map((a, i) => ({
          key: a.key || a.attr_key || '',
          value: a.value || a.attr_value || '',
          _key: `a-${i}-${a.key || ''}`,
        }))
      : [],
  };
}

/** Фасеты ленты /blog из сохранённого объявления (раздел + атрибуты каталога). */
export function catalogSelectionFromPage(page = {}) {
  const out = emptyCatalogSelection();
  const sec = page.catalog_section;
  if (sec?.slug) out.section = sec.slug;
  else if (page.catalog_section_id) out.section = String(page.catalog_section_id);
  for (const row of page.catalog_attrs || []) {
    const key = row.key || row.attr_key;
    const value = row.value || row.attr_value;
    if (key && value) out[key] = String(value);
  }
  return out;
}

/** То же, с подстановкой slug раздела по id из справочника. */
export async function catalogSelectionFromPageResolved(page = {}) {
  let selection = catalogSelectionFromPage(page);
  const token = selection.section;
  if (!token) return selection;
  const sections = await fetchCatalogSections();
  const hit = sections.find((s) => s.slug === token || s.id === token);
  if (hit?.slug) selection = { ...selection, section: hit.slug };
  return selection;
}

/** @deprecated aliases */
export function catalogTermsPayloadFromSelection(selection = {}) {
  const { section, ...rest } = selection || {};
  return { section, ...rest };
}

export function selectionFromCatalogByKind() {
  return emptyCatalogSelection();
}
