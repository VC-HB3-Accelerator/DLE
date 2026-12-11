'use strict';

const TRACKING_QUERY_KEYS = new Set([
  'gclid',
  'fbclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  '_ga',
]);

function isTrackingQueryKey(rawKey) {
  const key = String(rawKey || '').trim().toLowerCase();
  return key.startsWith('utm_') || TRACKING_QUERY_KEYS.has(key);
}

function normalizeQueryValue(raw) {
  if (Array.isArray(raw)) {
    return raw.map((value) => String(value ?? '').trim()).filter(Boolean);
  }
  return String(raw ?? '').trim();
}

function normalizeQueryForCache(query = {}, { omit = [], sectionAlias = false } = {}) {
  const omitted = new Set(omit);
  const normalized = {};
  for (const [rawKey, rawValue] of Object.entries(query || {})) {
    const key = String(rawKey || '').trim();
    if (!key || omitted.has(key) || isTrackingQueryKey(key)) continue;
    const value = normalizeQueryValue(rawValue);
    if (Array.isArray(value) ? value.length === 0 : !value) continue;
    normalized[key] = value;
  }
  if (sectionAlias) {
    if (!normalized.section && normalized.group) normalized.section = normalized.group;
    delete normalized.group;
  }
  return Object.fromEntries(
    Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b, 'ru'))
  );
}

function canonicalQueryCacheKey(query, options) {
  return JSON.stringify(normalizeQueryForCache(query, options));
}

module.exports = {
  canonicalQueryCacheKey,
  isTrackingQueryKey,
  normalizeQueryForCache,
};
