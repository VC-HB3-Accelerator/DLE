/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Аудит «удаление объявления под чистую»: карта связей page_id / FK
 * и счётчики для одной (или --page-id) карточки. НИЧЕГО не удаляет.
 *
 *   yarn audit:listing-delete
 *   yarn audit:listing-delete -- --page-id 1580584
 *   yarn audit:listing-delete -- --under-5m --sample 1
 */

'use strict';

const db = require('../db');
const { listingPriceAmount } = require('../utils/listingPrice');

/** FK ON DELETE CASCADE → admin_pages_simple (прод) */
const CASCADE_TABLES = [
  'admin_page_slug_aliases',
  'blog_feed_filter_pages',
  'page_catalog_attrs',
  'page_catalog_terms',
];

/** page_id есть, FK на pages нет (или не CASCADE) — чистить скриптом до DELETE */
const MANUAL_TABLES = [
  'content_media',
  'blog_comments',
  'blog_reactions',
  'blog_pinned_pages',
  'blog_subscription_sends',
  'listing_draft_publish_job_items',
];

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

async function countByPageId(q, table, pageId) {
  const { rows } = await q(`SELECT COUNT(*)::int AS c FROM ${table} WHERE page_id = $1`, [pageId]);
  return rows[0].c;
}

async function findSampleUnder5m(q) {
  const { rows } = await q(`
    SELECT id, slug, listing_price, status, show_in_blog, format, parent_id
    FROM admin_pages_simple
    WHERE listing_price IS NOT NULL AND BTRIM(listing_price) <> ''
      AND show_in_blog = TRUE
    ORDER BY id DESC
    LIMIT 500
  `);
  for (const r of rows) {
    const amount = listingPriceAmount(r.listing_price);
    if (amount == null || amount >= 5_000_000) continue;
    const media = await countByPageId(q, 'content_media', r.id);
    return { ...r, amount, media };
  }
  return null;
}

async function auditRag(q, pageId) {
  try {
    const { rows } = await q(
      `SELECT COUNT(*)::int AS c FROM rag_chunks
       WHERE row_id = $1 OR row_id LIKE $2`,
      [String(pageId), `${pageId}_chunk_%`]
    );
    return { rag_chunks: rows[0].c };
  } catch (e) {
    return { error: e.message };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const q = db.getQuery();

  console.log('=== FK → admin_pages_simple (ожидаемо как на проде) ===');
  console.log('CASCADE:', CASCADE_TABLES.join(', '));
  console.log('SET NULL: admin_pages_simple.parent_id');
  console.log('MANUAL (нет FK / не каскад):', MANUAL_TABLES.join(', '));
  console.log('');

  let page = null;
  if (args['page-id']) {
    const id = Number(args['page-id']);
    const { rows } = await q(
      `SELECT id, slug, listing_price, status, show_in_blog, format, parent_id
       FROM admin_pages_simple WHERE id = $1`,
      [id]
    );
    if (!rows[0]) {
      console.error('page not found', id);
      process.exit(1);
    }
    page = {
      ...rows[0],
      amount: listingPriceAmount(rows[0].listing_price),
      media: await countByPageId(q, 'content_media', id),
    };
  } else {
    page = await findSampleUnder5m(q);
  }

  if (!page) {
    console.error('Нет подходящего sample');
    process.exit(1);
  }

  const related = {};
  for (const t of [...MANUAL_TABLES, ...CASCADE_TABLES]) {
    related[t] = await countByPageId(q, t, page.id);
  }
  const { rows: ch } = await q(
    'SELECT COUNT(*)::int AS c FROM admin_pages_simple WHERE parent_id = $1',
    [page.id]
  );
  related['children_pages'] = ch[0].c;

  const report = {
    mode: 'audit_only_no_delete',
    page: {
      id: page.id,
      slug: page.slug,
      listing_price: page.listing_price,
      amount: page.amount,
      status: page.status,
      show_in_blog: page.show_in_blog,
      format: page.format,
    },
    related,
    rag: await auditRag(q, page.id),
    clean_delete_order: [
      'Канон: services/pageDeleteService.deletePageFully(id)',
      '1. content_media файлы+строки (contentMediaStore)',
      '2. blog_* + listing_draft_publish_job_items',
      '3. DELETE admin_pages_simple (FK CASCADE / SET NULL)',
      '4. rag removeDocument',
    ],
    gaps_vs_legacy_api_DELETE: [
      'Закрыто сервисом pageDeleteService + миграция 246 (FK)',
      'VALIDATE content_media_page_id_fkey — вручную off-peak при необходимости',
    ],
  };

  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
