/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

const db = require('../db');
const { withListingWatermark } = require('./mediaWatermarkService');
const { listingPriceForPublicRow } = require('../utils/listingPrice');

const TYPE_KEY = 'Тип';
const BRAND_KEY = 'Бренд';
const MAX_LIMIT = 12;

/** Заголовок карточки без хвоста « — Спецтехника · Продать · …». */
function shortTitle(title) {
  return String(title || '').split(' — ')[0].trim();
}

const CURRENT_SQL = `SELECT
   (SELECT attr_value FROM page_catalog_attrs
     WHERE page_id = $1 AND attr_key = $2 LIMIT 1) AS type_value,
   (SELECT attr_value FROM page_catalog_attrs WHERE page_id = $1 AND attr_key = $3 LIMIT 1) AS brand_value
 FROM admin_pages_simple p
 WHERE p.id = $1`;

/**
 * Порция ближайших по id карточек типа с одной стороны от курсора — строго по индексу
 * (attr_key, attr_value, page_id). Бренд и видимость проверяются уже у порции: в одном запросе
 * с фильтром по бренду планировщик для крупных типов читал и сортировал весь тип (до секунды на карточку).
 */
function nearestBatchSql(side) {
  const [cmp, dir] = side === 'up' ? ['>', 'ASC'] : ['<', 'DESC'];
  return `WITH t AS MATERIALIZED (
     SELECT page_id FROM page_catalog_attrs
     WHERE attr_key = $1 AND attr_value = $2 AND page_id ${cmp} $3
     ORDER BY page_id ${dir}
     LIMIT $4
   )
   SELECT t.page_id,
     (p.visibility = 'public' AND p.status = 'published' AND p.show_in_blog = TRUE
       AND p.slug IS NOT NULL AND TRIM(p.slug) <> '') AS visible,
     (SELECT b.attr_value FROM page_catalog_attrs b WHERE b.page_id = t.page_id AND b.attr_key = $5 LIMIT 1) AS brand
   FROM t
   LEFT JOIN admin_pages_simple p ON p.id = t.page_id
   ORDER BY t.page_id ${dir}`;
}
const NEAREST_BATCH_SQL = { up: nearestBatchSql('up'), down: nearestBatchSql('down') };
const FIRST_BATCH = 64;
const MAX_BATCH = 4096;

const DETAILS_SQL = `SELECT id, slug, title, summary, listing_price, settings,
   settings->'listing_media'->'photos'->>0 AS photo
 FROM admin_pages_simple WHERE id = ANY($1::int[])`;

/** До lim ближайших карточек того же бренда и до lim — другого, с одной стороны от id. */
async function nearestOnSide(query, side, id, typeKey, typeValue, brandValue, lim) {
  const same = [];
  const other = [];
  let cursor = id;
  let batch = FIRST_BATCH;
  while (same.length < lim || other.length < lim) {
    const { rows } = await query(NEAREST_BATCH_SQL[side], [typeKey, typeValue, cursor, batch, BRAND_KEY]);
    for (const r of rows) {
      if (!r.visible) continue;
      const bucket = (r.brand ?? null) === (brandValue ?? null) ? same : other;
      if (bucket.length < lim) bucket.push(Number(r.page_id));
    }
    if (rows.length < batch) break;
    cursor = Number(rows[rows.length - 1].page_id);
    batch = Math.min(batch * 4, MAX_BATCH);
  }
  return { same, other };
}

/**
 * Карточки блога того же «Типа»: сначала того же бренда, затем ближайшие по id.
 * photo — первое фото объявления (с водяным знаком), listing_price — цена как в ленте.
 * @param {number} pageId
 * @param {number} [limit=8]
 * @returns {Promise<Array<{id:number, slug:string, title:string, summary:string, photo:string|null, listing_price:string|null}>>}
 */
async function getSimilarBlogPages(pageId, limit = 8) {
  const id = Number(pageId);
  if (!Number.isInteger(id) || id <= 0) return [];
  const lim = Math.min(Math.max(Number(limit) || 8, 1), MAX_LIMIT);

  const query = db.getQuery();
  const { rows: [cur] } = await query(CURRENT_SQL, [id, TYPE_KEY, BRAND_KEY]);
  if (!cur || cur.type_value == null) return [];
  const [up, down] = await Promise.all([
    nearestOnSide(query, 'up', id, TYPE_KEY, cur.type_value, cur.brand_value, lim),
    nearestOnSide(query, 'down', id, TYPE_KEY, cur.type_value, cur.brand_value, lim),
  ]);
  const picked = [
    ...[...up.same, ...down.same].map((pid) => ({ pid, same: 1 })),
    ...[...up.other, ...down.other].map((pid) => ({ pid, same: 0 })),
  ]
    .sort((a, b) => (b.same - a.same) || (Math.abs(a.pid - id) - Math.abs(b.pid - id)) || (a.pid - b.pid))
    .slice(0, lim)
    .map((c) => c.pid);
  if (!picked.length) return [];

  const { rows } = await query(DETAILS_SQL, [picked]);
  const byId = new Map(rows.map((r) => [Number(r.id), r]));
  return picked.filter((pid) => byId.has(pid)).map((pid) => {
    const r = byId.get(pid);
    return {
      id: r.id,
      slug: String(r.slug).trim(),
      title: shortTitle(r.title),
      summary: r.summary || '',
      photo: r.photo ? withListingWatermark(String(r.photo)) : null,
      listing_price: listingPriceForPublicRow(r, r.settings),
    };
  });
}

module.exports = { getSimilarBlogPages, shortTitle };
