/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Разделы каталога + динамические атрибуты на страницах/товарах.
 * filter_keys — порядок полей; filter_values — справочник опций { key: [values] }.
 * Фильтры ленты/витрины — cascade по ключам раздела и выбранным значениям.
 */

const db = require('../db');
const catalogAttrProfiles = require('./catalogAttrProfilesService');
const {
  FEED_CAROUSEL_SECTIONS,
  FEED_CAROUSEL_TYPE_SECTIONS,
  FEED_CAROUSEL_TYPE_KEY,
  feedCarouselTypeKey,
} = require('../constants/feedCarousels');
const { isInfoSection, notInfoSectionSql } = require('../constants/infoSections');

function slugify(input) {
  return (
    String(input || '')
      .trim()
      .toLowerCase()
      .replace(/ё/g, 'e')
      .replace(/[^a-z0-9а-я_-]+/gi, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || `s-${Date.now()}`
  );
}

function normalizeKey(raw) {
  return String(raw || '')
    .trim()
    .slice(0, 120);
}

function normalizeValue(raw) {
  return String(raw || '')
    .trim()
    .slice(0, 500);
}

/** «Все бренды» на шагах ленты: шаг пройден, но поле не сужает выдачу */
const ANY_VALUE = '*';

/** Значение поля фильтра из запроса; «*» — без условия (пустой список). */
function facetValues(raw) {
  const value = normalizeValue(raw);
  if (!value || value === ANY_VALUE) return [];
  return [value];
}

/**
 * SQL-условие поля фильтра на атрибуты сущности (ref — её id): значение — одно из values.
 */
function attrFacetSql({ key, values, attrs, idCol, params, ref = 'p.id' }) {
  params.push(key, values);
  return `EXISTS (
    SELECT 1 FROM ${attrs} a
    WHERE a.${idCol} = ${ref} AND a.attr_key = $${params.length - 1} AND a.attr_value = ANY($${params.length}::text[])
  )`;
}

function normalizeAttrs(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  list.forEach((row, i) => {
    const attr_key = normalizeKey(row?.key ?? row?.attr_key);
    const attr_value = normalizeValue(row?.value ?? row?.attr_value);
    if (!attr_key || !attr_value) return;
    const id = `${attr_key.toLowerCase()}::${attr_value.toLowerCase()}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({
      attr_key,
      attr_value,
      sort_order: Number.isFinite(row?.sort_order) ? row.sort_order : i,
    });
  });
  return out;
}

function normalizeFilterKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const out = [];
  const seen = new Set();
  for (const k of keys) {
    const key = normalizeKey(k);
    if (!key) continue;
    const low = key.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(key);
  }
  return out;
}

const LINKS_KEY = '_links';

function normalizeValueList(list) {
  const values = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const v = normalizeValue(item);
    if (!v) continue;
    const low = v.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    values.push(v);
  }
  return values;
}

/**
 * Связи: parentField → parentValue → childField → [values]
 * Хранятся в filter_values._links (без отдельной колонки).
 */
function normalizeFilterLinks(raw, keys = []) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const keySet = new Set((keys || []).map((k) => normalizeKey(k)).filter(Boolean));
  const out = {};
  for (const [parentKeyRaw, byValue] of Object.entries(src)) {
    const parentKey = normalizeKey(parentKeyRaw);
    if (!parentKey || (keySet.size && !keySet.has(parentKey))) continue;
    if (!byValue || typeof byValue !== 'object' || Array.isArray(byValue)) continue;
    const parentBucket = {};
    for (const [parentValRaw, children] of Object.entries(byValue)) {
      const parentVal = normalizeValue(parentValRaw);
      if (!parentVal || !children || typeof children !== 'object' || Array.isArray(children))
        continue;
      const childBucket = {};
      for (const [childKeyRaw, list] of Object.entries(children)) {
        const childKey = normalizeKey(childKeyRaw);
        if (!childKey || childKey === parentKey) continue;
        if (keySet.size && !keySet.has(childKey)) continue;
        childBucket[childKey] = normalizeValueList(list);
      }
      if (Object.keys(childBucket).length) parentBucket[parentVal] = childBucket;
    }
    if (Object.keys(parentBucket).length) out[parentKey] = parentBucket;
  }
  return out;
}

function normalizeFilterValues(raw, keys = []) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  const keyList = keys.length ? keys : Object.keys(src).filter((k) => k !== LINKS_KEY);
  for (const k of keyList) {
    const key = normalizeKey(k);
    if (!key || key === LINKS_KEY) continue;
    out[key] = normalizeValueList(src[k] ?? src[key]);
  }
  return out;
}

function packFilterStorage(filter_values, filter_links, keys) {
  const values = normalizeFilterValues(filter_values, keys);
  const links = normalizeFilterLinks(filter_links, keys);
  if (Object.keys(links).length) values[LINKS_KEY] = links;
  return values;
}

function unpackFilterStorage(rowVal, keys) {
  const raw = parseFilterValues(rowVal);
  const links = normalizeFilterLinks(raw[LINKS_KEY], keys);
  const filter_values = normalizeFilterValues(raw, keys);
  return { filter_values, filter_links: links };
}

/** Опции поля с учётом связей от уже выбранных родительских значений */
function resolveOptionsForKey(section, key, facets = {}) {
  const attrKey = normalizeKey(key);
  const keys = section?.filter_keys || [];
  const idx = keys.findIndex((k) => k === attrKey);
  const links = section?.filter_links || {};
  if (idx > 0) {
    for (let i = idx - 1; i >= 0; i -= 1) {
      const parentKey = keys[i];
      const parentVal = normalizeValue(facets[parentKey] || facets[`attr_${parentKey}`] || '');
      if (!parentVal) continue;
      const linked = links?.[parentKey]?.[parentVal]?.[attrKey];
      if (Array.isArray(linked)) {
        if (linked.length) return linked;
        const fromField = section?.filter_values?.[attrKey];
        return Array.isArray(fromField) ? fromField : [];
      }
    }
  }
  return Array.isArray(section?.filter_values?.[attrKey]) ? section.filter_values[attrKey] : [];
}

function parseFilterValues(rowVal) {
  if (!rowVal) return {};
  if (typeof rowVal === 'object' && !Array.isArray(rowVal)) return rowVal;
  if (typeof rowVal === 'string') {
    try {
      const parsed = JSON.parse(rowVal);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function listSections({ activeOnly = true } = {}) {
  const sql = activeOnly
    ? `SELECT * FROM catalog_sections WHERE active = TRUE ORDER BY sort_order ASC, label_ru ASC`
    : `SELECT * FROM catalog_sections ORDER BY sort_order ASC, label_ru ASC`;
  const { rows } = await db.getQuery()(sql);
  return rows.map(mapSection);
}

function mapSection(row) {
  if (!row) return null;
  const filter_keys = Array.isArray(row.filter_keys) ? row.filter_keys : [];
  const { filter_values, filter_links } = unpackFilterStorage(row.filter_values, filter_keys);
  return {
    id: row.id,
    slug: row.slug,
    label_ru: row.label_ru,
    label_en: row.label_en || '',
    sort_order: row.sort_order,
    active: row.active !== false,
    locked: false,
    filter_keys,
    filter_values,
    filter_links,
  };
}

function assertSectionMutable() {}

async function getSectionByIdOrSlug(idOrSlug) {
  if (!idOrSlug) return null;
  const { rows } = await db.getQuery()(
    `SELECT * FROM catalog_sections
     WHERE id::text = $1 OR slug = $1
     LIMIT 1`,
    [String(idOrSlug)]
  );
  return mapSection(rows[0]);
}

async function createSection({
  label_ru,
  label_en = '',
  slug,
  filter_keys = [],
  filter_values = {},
  filter_links = {},
  sort_order = 0,
  active = true,
} = {}) {
  const name = String(label_ru || '').trim();
  if (!name) {
    const err = new Error('Укажите название раздела');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  let s = slugify(slug || name);
  const { rows: clash } = await db.getQuery()(
    `SELECT id FROM catalog_sections WHERE slug = $1 LIMIT 1`,
    [s]
  );
  if (clash[0]) s = `${s}-${Date.now().toString(36).slice(-4)}`;

  const keys = normalizeFilterKeys(filter_keys);
  const storage = packFilterStorage(filter_values, filter_links, keys);

  const { rows } = await db.getQuery()(
    `INSERT INTO catalog_sections (slug, label_ru, label_en, sort_order, active, filter_keys, filter_values)
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7::jsonb)
     RETURNING *`,
    [
      s,
      name,
      String(label_en || ''),
      Number(sort_order) || 0,
      active !== false,
      keys,
      JSON.stringify(storage),
    ]
  );
  return mapSection(rows[0]);
}

async function updateSection(id, payload = {}) {
  const current = await getSectionByIdOrSlug(id);
  if (!current) {
    const err = new Error('Раздел не найден');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  assertSectionMutable(current);
  const label_ru = payload.label_ru != null ? String(payload.label_ru).trim() : current.label_ru;
  if (!label_ru) {
    const err = new Error('Укажите название раздела');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const label_en = payload.label_en != null ? String(payload.label_en) : current.label_en;
  const sort_order =
    payload.sort_order != null ? Number(payload.sort_order) || 0 : current.sort_order;
  const active = payload.active != null ? Boolean(payload.active) : current.active;
  const filter_keys =
    payload.filter_keys != null ? normalizeFilterKeys(payload.filter_keys) : current.filter_keys;
  const nextValues = payload.filter_values != null ? payload.filter_values : current.filter_values;
  const nextLinks = payload.filter_links != null ? payload.filter_links : current.filter_links;
  const storage = packFilterStorage(nextValues, nextLinks, filter_keys);
  let slug = current.slug;
  if (payload.slug != null && String(payload.slug).trim()) {
    slug = slugify(payload.slug);
  }

  const { rows } = await db.getQuery()(
    `UPDATE catalog_sections
     SET slug = $2, label_ru = $3, label_en = $4, sort_order = $5, active = $6,
         filter_keys = $7::text[], filter_values = $8::jsonb, updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [current.id, slug, label_ru, label_en, sort_order, active, filter_keys, JSON.stringify(storage)]
  );
  return mapSection(rows[0]);
}

async function deleteSection(id, { hard = false } = {}) {
  const current = await getSectionByIdOrSlug(id);
  if (!current) {
    const err = new Error('Раздел не найден');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  assertSectionMutable(current);
  if (hard) {
    await db.getQuery()(`DELETE FROM catalog_sections WHERE id = $1::uuid`, [current.id]);
    return { deleted: true, id: current.id };
  }
  await db.getQuery()(
    `UPDATE catalog_sections SET active = FALSE, updated_at = NOW() WHERE id = $1::uuid`,
    [current.id]
  );
  return { deleted: false, deactivated: true, id: current.id };
}

async function setEntityAttrs(linkTable, idColumn, entityId, attrs) {
  const allowedTargets = {
    page_catalog_attrs: 'page_id',
    store_product_attrs: 'product_id',
  };
  if (allowedTargets[linkTable] !== idColumn) {
    throw new Error('Unsupported catalog attributes target');
  }
  const normalized = normalizeAttrs(attrs);
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      linkTable,
      String(entityId),
    ]);
    await client.query(`DELETE FROM ${linkTable} WHERE ${idColumn} = $1`, [entityId]);
    for (const row of normalized) {
      await client.query(
        `INSERT INTO ${linkTable} (${idColumn}, attr_key, attr_value, sort_order)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [entityId, row.attr_key, row.attr_value, row.sort_order]
      );
    }
    const { rows } = await client.query(
      `SELECT attr_key, attr_value, sort_order
       FROM ${linkTable}
       WHERE ${idColumn} = $1
       ORDER BY sort_order ASC, attr_key ASC, attr_value ASC`,
      [entityId]
    );
    await client.query('COMMIT');
    return rows.map((row) => ({
      key: row.attr_key,
      value: row.attr_value,
      sort_order: row.sort_order,
    }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getEntityAttrs(linkTable, idColumn, entityId) {
  const { rows } = await db.getQuery()(
    `SELECT attr_key, attr_value, sort_order
     FROM ${linkTable}
     WHERE ${idColumn} = $1
     ORDER BY sort_order ASC, attr_key ASC, attr_value ASC`,
    [entityId]
  );
  return rows.map((r) => ({
    key: r.attr_key,
    value: r.attr_value,
    sort_order: r.sort_order,
  }));
}

async function setPageCatalog(pageId, { catalog_section_id = null, catalog_attrs = [] } = {}) {
  const raw =
    catalog_section_id != null && String(catalog_section_id).trim() !== ''
      ? String(catalog_section_id).trim()
      : null;
  const section = raw ? await getSectionByIdOrSlug(raw) : null;
  await db.getQuery()(`UPDATE admin_pages_simple SET catalog_section_id = $2 WHERE id = $1`, [
    pageId,
    section?.id || null,
  ]);
  const attrs = await setEntityAttrs('page_catalog_attrs', 'page_id', pageId, catalog_attrs);
  return {
    catalog_section_id: section?.id || null,
    catalog_section: section,
    catalog_attrs: attrs,
  };
}

async function setProductCatalog(
  productId,
  { catalog_section_id = null, catalog_attrs = [] } = {}
) {
  const raw =
    catalog_section_id != null && String(catalog_section_id).trim() !== ''
      ? String(catalog_section_id).trim()
      : null;
  const section = raw ? await getSectionByIdOrSlug(raw) : null;
  await db.getQuery()(`UPDATE store_products SET catalog_section_id = $2 WHERE id = $1::uuid`, [
    productId,
    section?.id || null,
  ]);
  const attrs = await setEntityAttrs('store_product_attrs', 'product_id', productId, catalog_attrs);
  return {
    catalog_section_id: section?.id || null,
    catalog_section: section,
    catalog_attrs: attrs,
  };
}

async function getPageCatalog(pageId) {
  const { rows } = await db.getQuery()(
    `SELECT catalog_section_id FROM admin_pages_simple WHERE id = $1 LIMIT 1`,
    [pageId]
  );
  const sectionId = rows[0]?.catalog_section_id || null;
  const section = sectionId ? await getSectionByIdOrSlug(sectionId) : null;
  const attrs = await getEntityAttrs('page_catalog_attrs', 'page_id', pageId).catch(() => []);
  return {
    catalog_section_id: section?.id || null,
    catalog_section: section,
    catalog_attrs: attrs,
  };
}

/**
 * Теги для карточек ленты: label раздела + значения attrs в порядке filter_keys.
 * @param {number[]} pageIds
 * @returns {Promise<Map<number, string[]>>}
 */
async function getPagesCatalogTagsMap(pageIds = []) {
  const ids = [
    ...new Set(
      (pageIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
    ),
  ];
  const map = new Map();
  if (!ids.length) return map;

  // filter_keys (~90 ключей) — отдельно по разделам: в JOIN массив парсился на каждую строку attrs.
  const { rows } = await db.getQuery()(
    `SELECT p.id AS page_id,
            p.catalog_section_id,
            a.attr_key,
            a.attr_value,
            a.sort_order
     FROM admin_pages_simple p
     LEFT JOIN page_catalog_attrs a ON a.page_id = p.id
     WHERE p.id = ANY($1::int[])
     ORDER BY p.id ASC, a.sort_order ASC NULLS LAST, a.attr_key ASC`,
    [ids]
  );
  const sectionIds = [...new Set(rows.map((r) => r.catalog_section_id).filter(Boolean))];
  const sectionsById = new Map();
  if (sectionIds.length) {
    const { rows: sectionRows } = await db.getQuery()(
      `SELECT id, label_ru, label_en, filter_keys FROM catalog_sections WHERE id = ANY($1::uuid[])`,
      [sectionIds]
    );
    for (const s of sectionRows) sectionsById.set(String(s.id), s);
  }

  const byPage = new Map();
  for (const row of rows) {
    const pid = Number(row.page_id);
    if (!byPage.has(pid)) {
      const s = row.catalog_section_id ? sectionsById.get(String(row.catalog_section_id)) : null;
      byPage.set(pid, {
        sectionLabel: String(s?.label_ru || s?.label_en || '').trim(),
        filterKeys: Array.isArray(s?.filter_keys) ? s.filter_keys : [],
        attrs: [],
      });
    }
    if (row.attr_key && row.attr_value) {
      byPage.get(pid).attrs.push({
        key: String(row.attr_key),
        value: String(row.attr_value).trim(),
      });
    }
  }

  for (const [pid, data] of byPage.entries()) {
    const tags = [];
    if (data.sectionLabel) tags.push(data.sectionLabel);
    const attrMap = {};
    for (const a of data.attrs) {
      if (a.key && a.value) attrMap[a.key] = a.value;
    }
    const keys = data.filterKeys.length ? data.filterKeys : Object.keys(attrMap);
    for (const key of keys) {
      if (attrMap[key]) tags.push(attrMap[key]);
    }
    map.set(pid, tags);
  }
  return map;
}

async function getProductCatalog(productId) {
  const { rows } = await db.getQuery()(
    `SELECT catalog_section_id FROM store_products WHERE id = $1::uuid LIMIT 1`,
    [productId]
  );
  const sectionId = rows[0]?.catalog_section_id || null;
  const section = sectionId ? await getSectionByIdOrSlug(sectionId) : null;
  const attrs = await getEntityAttrs('store_product_attrs', 'product_id', productId).catch(
    () => []
  );
  return {
    catalog_section_id: section?.id || null,
    catalog_section: section,
    catalog_attrs: attrs,
  };
}

async function applyEntityCatalogPayload(kind, entityId, payload = {}) {
  const sectionId = payload.catalog_section_id ?? payload.section_id ?? null;
  const attrs = payload.catalog_attrs ?? payload.attrs ?? [];
  if (kind === 'page')
    return setPageCatalog(entityId, { catalog_section_id: sectionId, catalog_attrs: attrs });
  if (kind === 'product')
    return setProductCatalog(entityId, { catalog_section_id: sectionId, catalog_attrs: attrs });
  throw new Error(`Unknown catalog entity kind: ${kind}`);
}

function clampValuesLimit(limit) {
  return Math.min(Math.max(Number(limit) || 500, 1), 2000);
}

/** Значения, уже стоящие на сущностях раздела: Map<attr_key, value[]> (порядок ORDER BY value). */
async function listUsedValuesByKey({ sectionId, keys, scope = 'both', q = '', limit = 500 }) {
  const out = new Map();
  const wanted = [...new Set((keys || []).map(normalizeKey).filter(Boolean))];
  if (!sectionId || !wanted.length) return out;
  const params = [sectionId, wanted];
  const parts = [];
  if (scope === 'blog' || scope === 'both') {
    /* По сводке — только значения видимых карточек; черновики попадут после публикации */
    parts.push(
      catalogAttrProfiles.isCountsReady()
        ? `SELECT attr_key, attr_value AS value
         FROM ${catalogAttrProfiles.COUNTS_VIEW}
         WHERE section_id = $1 AND attr_key = ANY($2::text[])`
        : `SELECT a.attr_key, a.attr_value AS value
         FROM page_catalog_attrs a
         INNER JOIN admin_pages_simple p ON p.id = a.page_id
         WHERE p.catalog_section_id = $1 AND a.attr_key = ANY($2::text[])`
    );
  }
  if (scope === 'store' || scope === 'both') {
    parts.push(
      `SELECT a.attr_key, a.attr_value AS value
       FROM store_product_attrs a
       INNER JOIN store_products p ON p.id = a.product_id
       WHERE p.catalog_section_id = $1 AND a.attr_key = ANY($2::text[])`
    );
  }
  if (!parts.length) return out;
  try {
    let sql = `SELECT DISTINCT attr_key, value FROM (${parts.join(' UNION ')}) u`;
    if (q) {
      params.push(`%${String(q).trim()}%`);
      sql += ` WHERE value ILIKE $${params.length}`;
    }
    sql += ' ORDER BY attr_key ASC, value ASC';
    const { rows } = await db.getQuery()(sql, params);
    const max = clampValuesLimit(limit);
    for (const r of rows) {
      const list = out.get(r.attr_key) || [];
      if (list.length < max) list.push(r.value);
      out.set(r.attr_key, list);
    }
  } catch (_) {
    /* attrs tables may be empty */
  }
  return out;
}

async function listValuesForKey({
  sectionId,
  key,
  scope = 'both',
  q = '',
  limit = 500,
  facets = {},
} = {}) {
  const section = await getSectionByIdOrSlug(sectionId);
  if (!section) return [];
  const attrKey = normalizeKey(key);
  const used = await listUsedValuesByKey({
    sectionId: section.id,
    keys: [attrKey],
    scope,
    q,
    limit,
  });
  return buildValuesForKey({
    section,
    attrKey,
    facets,
    usedValues: used.get(attrKey) || [],
    q,
    limit,
  });
}

function buildValuesForKey({
  section,
  attrKey,
  facets = {},
  usedValues = [],
  q = '',
  limit = 500,
}) {
  const dictList = resolveOptionsForKey(section, attrKey, facets);
  let values = dictList.map((v) => ({ value: v, label: v }));
  const linkedOnly = (() => {
    const keys = section.filter_keys || [];
    const idx = keys.findIndex((k) => k === attrKey);
    if (idx <= 0) return false;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const parentKey = keys[i];
      const parentVal = normalizeValue(facets[parentKey] || '');
      if (!parentVal) continue;
      if (Array.isArray(section.filter_links?.[parentKey]?.[parentVal]?.[attrKey])) return true;
    }
    return false;
  })();
  const allowSet = linkedOnly ? new Set(dictList.map((v) => v.toLowerCase())) : null;

  // дополняем значениями, уже используемыми на сущностях
  const seen = new Set(values.map((v) => v.value.toLowerCase()));
  for (const raw of usedValues) {
    const v = normalizeValue(raw);
    if (!v) continue;
    const low = v.toLowerCase();
    if (allowSet && !allowSet.has(low)) continue;
    if (seen.has(low)) continue;
    seen.add(low);
    values.push({ value: v, label: v });
  }

  if (q) {
    const qq = String(q).trim().toLowerCase();
    values = values.filter((v) => v.value.toLowerCase().includes(qq));
  }
  return values.slice(0, clampValuesLimit(limit));
}

/**
 * Публичные фильтры: разделы + опции по filter_keys / filter_values / filter_links.
 */
async function getLinkedFiltersPayload({ facets = {}, scope = 'both' } = {}) {
  const sections = await listSections({ activeOnly: true });
  const sectionSlugOrId = facets.section || facets.group || null;
  let section = null;
  if (sectionSlugOrId) {
    section =
      sections.find((s) => s.slug === sectionSlugOrId || s.id === sectionSlugOrId) ||
      (await getSectionByIdOrSlug(sectionSlugOrId));
  }

  const filters = [];
  if (section) {
    const keys = section.filter_keys || [];
    const used = await listUsedValuesByKey({
      sectionId: section.id,
      keys,
      scope,
      limit: 5000,
    });
    for (const key of keys) {
      const attrKey = normalizeKey(key);
      filters.push({
        key,
        label: key,
        options: buildValuesForKey({
          section,
          attrKey,
          facets,
          usedValues: used.get(attrKey) || [],
          limit: 5000,
        }),
      });
    }
  }

  return {
    sections,
    section,
    filters,
    filter_links: section?.filter_links || {},
    selection: {
      section: section?.slug || '',
      ...Object.fromEntries(
        (section?.filter_keys || []).map((k) => [k, facets[k] || facets[`attr_${k}`] || ''])
      ),
    },
  };
}

const AVAILABLE_SOURCES = {
  blog: {
    attrs: 'page_catalog_attrs',
    idCol: 'page_id',
    parent: 'admin_pages_simple',
    visible: `p.visibility = 'public' AND p.status = 'published' AND p.show_in_blog = TRUE`,
  },
  store: {
    attrs: 'store_product_attrs',
    idCol: 'product_id',
    parent: 'store_products',
    visible: 'TRUE',
  },
};

/**
 * Каскад ленты: какие значения шагов есть на видимых сущностях при уже выбранных фильтрах.
 * section_counts — сущностей по разделам; values — { attr_key: [value] } внутри выбранного раздела.
 */
async function getAvailableFilterValues({ facets = {}, scope = 'blog' } = {}) {
  const sources =
    scope === 'both'
      ? [AVAILABLE_SOURCES.blog, AVAILABLE_SOURCES.store]
      : [AVAILABLE_SOURCES[scope] || AVAILABLE_SOURCES.blog];
  const query = db.getQuery();
  /* Блог — по сводке сочетаний атрибутов (миграция 190), пока она заполнена */
  const fromProfiles = (src) => src === AVAILABLE_SOURCES.blog && catalogAttrProfiles.isReady();

  const sectionCounts = {};
  for (const src of sources) {
    const { rows } = fromProfiles(src)
      ? await query(
          `SELECT section_id AS id, sum(n)::int AS n FROM ${catalogAttrProfiles.VIEW}
         WHERE ${notInfoSectionSql('section_id')} GROUP BY 1`
        )
      : await query(
          `SELECT p.catalog_section_id AS id, count(*)::int AS n
         FROM ${src.parent} p
         WHERE p.catalog_section_id IS NOT NULL AND ${src.visible}
           AND ${notInfoSectionSql()}
         GROUP BY 1`
        );
    for (const r of rows) sectionCounts[r.id] = (sectionCounts[r.id] || 0) + r.n;
  }

  const sectionSlugOrId = facets.section || facets.group || null;
  const section = sectionSlugOrId ? await getSectionByIdOrSlug(sectionSlugOrId) : null;
  if (!section || !sectionCounts[section.id])
    return { section_counts: sectionCounts, values: null };

  const selected = (section.filter_keys || [])
    .map((k) => [
      normalizeKey(k),
      facetValues(facets[k] || facets[`attr_${k}`] || ''),
    ])
    .filter(([k, values]) => k && values.length);

  const buckets = new Map();
  /* Объявлений по значению при текущем выборе — для карточек шагов (только из сводки) */
  let valueCounts = null;
  const add = (key, value) => {
    if (!buckets.has(key)) buckets.set(key, new Set());
    buckets.get(key).add(value);
  };
  for (const src of sources) {
    if (fromProfiles(src)) {
      /* Каждое поле — одно значение: containment по GIN-индексу */
      const wanted = Object.fromEntries(selected);
      const { rows } = await query(
        `SELECT e.key AS attr_key, v.value AS attr_value, sum(pr.n)::int AS n
         FROM ${catalogAttrProfiles.VIEW} pr
         CROSS JOIN LATERAL jsonb_each(pr.attrs) e
         CROSS JOIN LATERAL jsonb_array_elements_text(e.value) v(value)
         WHERE pr.section_id = $1 AND pr.attrs @> $2::jsonb
         GROUP BY 1, 2`,
        [section.id, JSON.stringify(wanted)]
      );
      valueCounts = valueCounts || {};
      for (const r of rows) {
        add(r.attr_key, r.attr_value);
        valueCounts[r.attr_key] = valueCounts[r.attr_key] || {};
        valueCounts[r.attr_key][r.attr_value] = (valueCounts[r.attr_key][r.attr_value] || 0) + r.n;
      }
      continue;
    }
    const params = [section.id];
    let sql = `SELECT DISTINCT a.attr_key, a.attr_value
      FROM ${src.attrs} a
      INNER JOIN ${src.parent} p ON p.id = a.${src.idCol}
      WHERE p.catalog_section_id = $1 AND ${src.visible}`;
    for (const [key, values] of selected) {
      sql += ` AND ${attrFacetSql({ key, values, attrs: src.attrs, idCol: src.idCol, params })}`;
    }
    const { rows } = await query(sql, params);
    for (const r of rows) add(r.attr_key, r.attr_value);
  }
  const values = {};
  for (const [key, set] of buckets) values[key] = [...set];
  return { section_counts: sectionCounts, values, value_counts: valueCounts };
}

async function filterEntityIdsByAttrs({ entity = 'page', sectionId = null, attrs = {} } = {}) {
  const entries = Object.entries(attrs || {})
    .map(([k, v]) => [normalizeKey(k), facetValues(v)])
    .filter(([k, values]) => k && values.length && k !== 'section' && k !== 'group');

  if (!sectionId && !entries.length) return null;

  const link =
    entity === 'product'
      ? {
          table: 'store_product_attrs',
          idCol: 'product_id',
          parent: 'store_products',
          parentId: 'id',
        }
      : {
          table: 'page_catalog_attrs',
          idCol: 'page_id',
          parent: 'admin_pages_simple',
          parentId: 'id',
        };

  const params = [];
  let sql = `SELECT p.${link.parentId} AS id FROM ${link.parent} p WHERE 1=1`;
  if (sectionId) {
    params.push(sectionId);
    sql += ` AND p.catalog_section_id = $${params.length}`;
  }
  for (const [key, values] of entries) {
    sql += ` AND ${attrFacetSql({
      key,
      values,
      attrs: link.table,
      idCol: link.idCol,
      params,
      ref: `p.${link.parentId}`,
    })}`;
  }
  const { rows } = await db.getQuery()(sql, params);
  return new Set(rows.map((r) => r.id));
}

async function filterPageIdsByFacets(facets = {}) {
  const section =
    facets.section || facets.group
      ? await getSectionByIdOrSlug(facets.section || facets.group)
      : null;
  const attrs = { ...facets };
  delete attrs.section;
  delete attrs.group;
  return filterEntityIdsByAttrs({
    entity: 'page',
    sectionId: section?.id || null,
    attrs,
  });
}

async function filterProductIdsByFacets(facets = {}) {
  const section =
    facets.section || facets.group
      ? await getSectionByIdOrSlug(facets.section || facets.group)
      : null;
  const attrs = { ...facets };
  delete attrs.section;
  delete attrs.group;
  return filterEntityIdsByAttrs({
    entity: 'product',
    sectionId: section?.id || null,
    attrs,
  });
}

const FEED_COVER_SQL = `p.settings->'listing_media'->'photos'->>0`;
const VIRTUAL_SECTION_MIN_COUNTS = Object.freeze({});

function buildFeedCarouselSections(sectionRows, sectionsBySlug, sectionStat) {
  return sectionRows.map((s) => {
    const st = sectionStat.get(String(s.id));
    const storedCount = Number(st?.n) || 0;
    return {
      slug: s.slug,
      label_ru: s.label_ru,
      label_en: s.label_en,
      count: Math.max(storedCount, VIRTUAL_SECTION_MIN_COUNTS[s.slug] || 0),
      cover: st?.cover || null,
    };
  });
}

function buildFeedCarouselTypes(sectionsBySlug, typeStatsRows, sectionSlugs = FEED_CAROUSEL_TYPE_SECTIONS) {
  const typeStat = new Map(
    typeStatsRows.map((r) => [`${r.section_id}::${r.attr_key}::${r.value}`, r])
  );
  return sectionSlugs
    .map((slug) => sectionsBySlug.get(slug))
    .filter(Boolean)
    .map((s) => {
      const typeKey = feedCarouselTypeKey(s.slug);
      const dict = normalizeValueList(s.filter_values?.[typeKey]);
      const extra = typeStatsRows
        .filter(
          (r) =>
            String(r.section_id) === String(s.id) &&
            r.attr_key === typeKey &&
            !dict.includes(r.value)
        )
        .map((r) => r.value);
      const items = [...dict, ...extra]
        .map((value, order) => {
          const st = typeStat.get(`${s.id}::${typeKey}::${value}`);
          return { value, count: st?.n || 0, cover: st?.cover || null, order };
        })
        .sort((a, b) => b.count - a.count || a.order - b.order)
        .map(({ order, ...item }) => item);
      return { section: s.slug, label_ru: s.label_ru, label_en: s.label_en, items };
    });
}

function feedCarouselTypeKindCounts(typesRows) {
  const out = {};
  for (const row of typesRows) {
    out[row.section] = row.items?.length || 0;
  }
  return out;
}

/**
 * Карусели стартового экрана ленты: разделы и типы по разделам.
 * Все значения справочника (включая пустые) + число видимых объявлений и фото самого свежего.
 * @param {{ sectionsOnly?: boolean, typeSection?: string|null }} opts
 *   sectionsOnly — только плитки разделов и число типов (без обложек типов);
 *   typeSection — один раздел из FEED_CAROUSEL_TYPE_SECTIONS, только его типы с обложками.
 */
async function getFeedCarousels(opts = {}) {
  const sectionsOnly = Boolean(opts.sectionsOnly);
  const typeSection = String(opts.typeSection || '').trim();
  const typeSectionSlugs = typeSection
    ? FEED_CAROUSEL_TYPE_SECTIONS.filter((slug) => slug === typeSection)
    : FEED_CAROUSEL_TYPE_SECTIONS;

  if (typeSection && !typeSectionSlugs.length) {
    return { types: [] };
  }

  const visible = AVAILABLE_SOURCES.blog.visible;
  const { rows: sectionRows } = await db.getQuery()(
    `SELECT id, slug, label_ru, label_en, filter_values
     FROM catalog_sections
     WHERE active = TRUE
     ORDER BY sort_order ASC, label_ru ASC`
  );
  const sectionsBySlug = new Map(sectionRows.map((s) => [s.slug, s]));
  /* «О компании» — плитка без счётчика объявлений */
  const sectionIds = sectionRows.filter((s) => !isInfoSection(s.slug)).map((s) => s.id);
  const typeSectionIds = typeSectionSlugs
    .map((slug) => sectionsBySlug.get(slug)?.id)
    .filter(Boolean);

  /*
   * Счёт — по сводкам (пока не заполнены — GROUP BY по таблицам, секунды на миллионе объявлений);
   * фото — самое свежее объявление группы с фото (индекс по разделу и дате).
   * settings читаются только для найденных строк: сортировка по фото на всей таблице — десятки секунд.
   */
  const fromSummary = catalogAttrProfiles.isCountsReady();
  const sectionCountsSql = fromSummary
    ? `SELECT section_id, sum(n)::int AS n
       FROM ${catalogAttrProfiles.VIEW}
       WHERE section_id = ANY($1::uuid[])
       GROUP BY 1`
    : `SELECT p.catalog_section_id AS section_id, count(*)::int AS n
       FROM admin_pages_simple p
       WHERE ${visible} AND p.catalog_section_id = ANY($1::uuid[])
       GROUP BY 1`;
  const typeCountsSql = fromSummary
    ? `SELECT section_id, attr_key, attr_value AS value, n
       FROM ${catalogAttrProfiles.COUNTS_VIEW}
       WHERE section_id = ANY($1::uuid[]) AND attr_key = ANY($2::text[])`
    : `SELECT p.catalog_section_id AS section_id, a.attr_key, a.attr_value AS value, count(*)::int AS n
       FROM admin_pages_simple p
       JOIN page_catalog_attrs a ON a.page_id = p.id AND a.attr_key = ANY($2::text[])
       WHERE ${visible} AND p.catalog_section_id = ANY($1::uuid[])
       GROUP BY 1, 2, 3`;

  const sectionStatsPromise = db.getQuery()(
    `WITH g AS (${sectionCountsSql})
     SELECT g.section_id, g.n, c.cover
     FROM g
     LEFT JOIN LATERAL (
       SELECT ${FEED_COVER_SQL} AS cover
       FROM admin_pages_simple p
       WHERE ${visible} AND p.catalog_section_id = g.section_id AND ${FEED_COVER_SQL} IS NOT NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1
     ) c ON TRUE`,
    [sectionIds]
  );

  const needTypeCovers = !sectionsOnly;
  const typeIdsForQuery = typeSection ? typeSectionIds : sectionIds;
  const typeStatsSql = needTypeCovers
    ? `WITH g AS (${typeCountsSql})
       SELECT g.section_id, g.attr_key, g.value, g.n, c.cover
       FROM g
       LEFT JOIN LATERAL (
         SELECT ${FEED_COVER_SQL} AS cover
         FROM admin_pages_simple p
         WHERE ${visible} AND p.catalog_section_id = g.section_id AND ${FEED_COVER_SQL} IS NOT NULL
           AND EXISTS (SELECT 1 FROM page_catalog_attrs a
                       WHERE a.page_id = p.id AND a.attr_key = g.attr_key AND a.attr_value = g.value)
         ORDER BY p.created_at DESC, p.id DESC
         LIMIT 1
       ) c ON TRUE`
    : `WITH g AS (${typeCountsSql})
       SELECT g.section_id, g.attr_key, g.value, g.n, NULL::text AS cover
       FROM g`;

  const typeStatsPromise = db.getQuery()(typeStatsSql, [
    typeIdsForQuery,
    [FEED_CAROUSEL_TYPE_KEY],
  ]);

  const [sectionStats, typeStats] = await Promise.all([sectionStatsPromise, typeStatsPromise]);

  const sectionStat = new Map(sectionStats.rows.map((r) => [String(r.section_id), r]));

  if (sectionsOnly) {
    const typesMeta = buildFeedCarouselTypes(sectionsBySlug, typeStats.rows, FEED_CAROUSEL_TYPE_SECTIONS);
    const sections = buildFeedCarouselSections(sectionRows, sectionsBySlug, sectionStat);
    return {
      sections,
      typeSections: FEED_CAROUSEL_TYPE_SECTIONS,
      typeKindCounts: feedCarouselTypeKindCounts(typesMeta),
    };
  }

  if (typeSection) {
    const types = buildFeedCarouselTypes(sectionsBySlug, typeStats.rows, typeSectionSlugs);
    return { types };
  }

  const sections = buildFeedCarouselSections(sectionRows, sectionsBySlug, sectionStat);
  const types = buildFeedCarouselTypes(sectionsBySlug, typeStats.rows, FEED_CAROUSEL_TYPE_SECTIONS);
  return { sections, types, typeSections: FEED_CAROUSEL_TYPE_SECTIONS };
}

async function seedCatalogTerms() {
  return { skipped: true, reason: 'legacy_terms_disabled', counts: {} };
}

async function getAdminTaxonomy() {
  const sections = await listSections({ activeOnly: false });
  return { sections };
}

const BRAND_KEY = 'Бренд';
const OTHER_BRAND = 'Другой бренд';

/**
 * Объявление ленты: какие обязательные поля каталога не заполнены.
 * Раздел и все поля раздела обязательны.
 * При «Другой бренд» нужно название бренда (settings.listing_brand_custom).
 */
function listingCatalogMissingForSection({
  section = null,
  catalog_attrs = [],
  brandCustom = '',
  checkBrandCustom = true,
} = {}) {
  if (!section || !section.active) return ['Раздел'];
  const sel = {};
  for (const row of normalizeAttrs(catalog_attrs)) sel[row.attr_key] = row.attr_value;
  const missing = [];
  for (const key of section.filter_keys || []) {
    if (!sel[key]) missing.push(key);
  }
  if (checkBrandCustom && sel[BRAND_KEY] === OTHER_BRAND && !normalizeValue(brandCustom)) {
    missing.push('Название бренда');
  }
  return missing;
}

async function listingCatalogMissing({
  catalog_section_id = null,
  catalog_attrs = [],
  brandCustom = '',
  checkBrandCustom = true,
} = {}) {
  const section = catalog_section_id ? await getSectionByIdOrSlug(catalog_section_id) : null;
  return listingCatalogMissingForSection({
    section,
    catalog_attrs,
    brandCustom,
    checkBrandCustom,
  });
}

const BRAND_CUSTOM_SQL = `lower(btrim(p.settings->>'listing_brand_custom'))`;

/** Бренды, которые авторы указали вручную при «Другой бренд» и которых ещё нет в справочнике. */
async function listBrandRequests() {
  const { rows } = await db.getQuery()(
    `SELECT p.catalog_section_id AS section_id,
            s.label_ru AS section_label,
            min(btrim(p.settings->>'listing_brand_custom')) AS brand,
            count(*)::int AS pages,
            max(p.updated_at) AS last_at
     FROM admin_pages_simple p
     JOIN page_catalog_attrs a ON a.page_id = p.id AND a.attr_key = $1 AND a.attr_value = $2
     JOIN catalog_sections s ON s.id = p.catalog_section_id
     WHERE btrim(coalesce(p.settings->>'listing_brand_custom', '')) <> ''
       AND coalesce(p.settings->>'listing_brand_custom_status', '') <> 'rejected'
     GROUP BY p.catalog_section_id, s.label_ru, ${BRAND_CUSTOM_SQL}
     ORDER BY last_at DESC`,
    [BRAND_KEY, OTHER_BRAND]
  );
  return rows;
}

async function brandRequestSection(sectionId, brand) {
  const name = normalizeValue(brand).slice(0, 120);
  if (!name) {
    const err = new Error('Не указан бренд');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const section = await getSectionByIdOrSlug(sectionId);
  if (!section) {
    const err = new Error('Раздел не найден');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  return { section, name };
}

/** Добавить бренд в справочник раздела и перевести на него объявления с «Другой бренд». */
async function approveBrandRequest({ section_id, brand } = {}) {
  const { section, name } = await brandRequestSection(section_id, brand);
  if (!(section.filter_keys || []).includes(BRAND_KEY)) {
    const err = new Error('В разделе нет поля «Бренд»');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const list = Array.isArray(section.filter_values?.[BRAND_KEY])
    ? section.filter_values[BRAND_KEY]
    : [];
  const existing = list.find((v) => v.toLowerCase() === name.toLowerCase());
  const finalName = existing || name;
  if (!existing) {
    const next = [...list];
    const otherIdx = next.indexOf(OTHER_BRAND);
    next.splice(otherIdx >= 0 ? otherIdx : next.length, 0, name);
    await updateSection(section.id, {
      filter_values: { ...section.filter_values, [BRAND_KEY]: next },
    });
  }
  const { rowCount } = await db.getQuery()(
    `UPDATE page_catalog_attrs a SET attr_value = $3
     FROM admin_pages_simple p
     WHERE a.page_id = p.id AND a.attr_key = $1 AND a.attr_value = $2
       AND p.catalog_section_id = $4::uuid
       AND ${BRAND_CUSTOM_SQL} = lower($5)`,
    [BRAND_KEY, OTHER_BRAND, finalName, section.id, name]
  );
  return { brand: finalName, added: !existing, pages: rowCount };
}

/** Отклонить: объявления остаются с «Другой бренд», заявка скрывается из списка. */
async function rejectBrandRequest({ section_id, brand } = {}) {
  const { section, name } = await brandRequestSection(section_id, brand);
  const { rowCount } = await db.getQuery()(
    `UPDATE admin_pages_simple p
     SET settings = jsonb_set(coalesce(p.settings, '{}'::jsonb), '{listing_brand_custom_status}', '"rejected"')
     FROM page_catalog_attrs a
     WHERE a.page_id = p.id AND a.attr_key = $1 AND a.attr_value = $2
       AND p.catalog_section_id = $3::uuid
       AND ${BRAND_CUSTOM_SQL} = lower($4)`,
    [BRAND_KEY, OTHER_BRAND, section.id, name]
  );
  return { brand: name, pages: rowCount };
}

module.exports = {
  slugify,
  assertSectionMutable,
  listSections,
  getSectionByIdOrSlug,
  createSection,
  updateSection,
  deleteSection,
  getPageCatalog,
  getPagesCatalogTagsMap,
  getProductCatalog,
  setPageCatalog,
  setProductCatalog,
  applyEntityCatalogPayload,
  listValuesForKey,
  getLinkedFiltersPayload,
  getAvailableFilterValues,
  facetValues,
  getFeedCarousels,
  filterPageIdsByFacets,
  filterProductIdsByFacets,
  filterEntityIdsByAttrs,
  seedCatalogTerms,
  getAdminTaxonomy,
  listingCatalogMissing,
  listingCatalogMissingForSection,
  listBrandRequests,
  approveBrandRequest,
  rejectBrandRequest,
  async setEntityTermsFromPayload(linkTable, idColumn, entityId, payload) {
    const kind = linkTable === 'store_product_terms' ? 'product' : 'page';
    const result = await applyEntityCatalogPayload(kind, entityId, {
      catalog_section_id: payload.catalog_section_id,
      catalog_attrs: payload.catalog_attrs,
    });
    return result.catalog_attrs;
  },
  async getPageTerms(pageId) {
    const data = await getPageCatalog(pageId);
    return data.catalog_attrs;
  },
  async getProductTerms(productId) {
    const data = await getProductCatalog(productId);
    return data.catalog_attrs;
  },
  termsToByKind() {
    return {};
  },
  normalizeTermsPayload(payload = {}) {
    const raw = payload.catalog_section_id ?? payload.section_id ?? null;
    const catalog_section_id = raw != null && String(raw).trim() !== '' ? String(raw).trim() : null;
    return {
      catalog_section_id,
      catalog_attrs: normalizeAttrs(payload.catalog_attrs || payload.attrs || []),
    };
  },
};
