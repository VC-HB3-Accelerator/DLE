/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Каноническое удаление admin_pages_simple «под чистую»:
 * media(+файлы) → manual page_id tables → DELETE page (CASCADE/SET NULL) →
 * RAG → feed dirty → SWR.
 *
 * @see ТЗ/в-работе/TZ_PAGE_DELETE_CASCADE.ru.md
 */

'use strict';

const db = require('../db');
const logger = require('../utils/logger');

/** Таблицы с page_id без надёжного FK CASCADE — чистим явно до DELETE page. */
const MANUAL_PAGE_ID_TABLES = [
  'content_media', // строки; файлы — отдельно через contentMediaStore
  'blog_comments',
  'blog_reactions',
  'blog_pinned_pages',
  'blog_subscription_sends',
  'listing_draft_publish_job_items',
];

function getQuery(client) {
  if (client && typeof client.query === 'function') {
    return (text, params) => client.query(text, params);
  }
  return db.getQuery();
}

async function tableExists(q, tableName) {
  const { rows } = await q(`SELECT to_regclass($1) AS reg`, [`public.${tableName}`]);
  return Boolean(rows[0] && rows[0].reg);
}

async function deleteManualRows(q, pageId) {
  const deleted = {};
  for (const table of MANUAL_PAGE_ID_TABLES) {
    if (table === 'content_media') {
      // строки media удаляем после unlink файлов; здесь только если остались
      continue;
    }
    if (!(await tableExists(q, table))) {
      deleted[table] = 0;
      continue;
    }
    try {
      const res = await q(`DELETE FROM ${table} WHERE page_id = $1`, [pageId]);
      deleted[table] = res.rowCount || 0;
    } catch (e) {
      logger.warn(`[pageDelete] ${table}: ${e.message}`);
      deleted[table] = -1;
    }
  }
  return deleted;
}

/**
 * Медиа страницы: без deleteMediaById (тот сканит listing_media по всем pages — минуты на файл).
 * Страница всё равно удаляется следом → отвязка listing_media не нужна.
 */
async function deleteMediaForPage(pageId) {
  const q = db.getQuery();
  const fs = require('fs');
  const fsp = fs.promises;
  const path = require('path');
  const errors = [];

  const { rows } = await q(
    `SELECT id, file_hash, file_path, storage, status, upload_id
     FROM content_media WHERE page_id = $1`,
    [pageId]
  );

  const del = await q(`DELETE FROM content_media WHERE page_id = $1`, [pageId]);
  const mediaDeleted = del.rowCount || 0;

  // снять файлы, если hash больше нигде не используется
  const seen = new Set();
  for (const row of rows) {
    const hash = String(row.file_hash || '').trim();
    const filePath = String(row.file_path || '').trim();
    const key = `${hash}:${filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (hash) {
        const { rows: c } = await q(
          'SELECT COUNT(*)::int AS count FROM content_media WHERE file_hash = $1',
          [hash]
        );
        if (c[0].count > 0) continue;
      }
      if (row.storage === 'disk' && filePath) {
        // тот же корень, что contentMediaStore.uploads/content
        const abs = path.isAbsolute(filePath)
          ? filePath
          : path.join(__dirname, '..', filePath);
        await fsp.unlink(abs).catch((e) => {
          if (e.code !== 'ENOENT') errors.push({ file: filePath, error: e.message });
        });
      }
      if (row.status === 'pending' && row.upload_id) {
        const tmpDir = path.join(__dirname, '..', 'uploads', 'content', 'tmp', String(row.upload_id));
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    } catch (e) {
      errors.push({ mediaId: row.id, error: e.message || String(e) });
    }
  }

  return { mediaDeleted, mediaFound: rows.length, mediaErrors: errors, fastPath: true };
}

/**
 * Полное удаление страницы/объявления.
 * @param {number|string} pageId
 * @param {{ skipRag?: boolean, skipSwrCache?: boolean, client?: object }} [opts]
 */
async function deletePageFully(pageId, opts = {}) {
  const id = Number(pageId);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, reason: 'invalid_id' };
  }

  const q = getQuery(opts.client);
  const { rows: pageRows } = await q(
    `SELECT id, slug, format, status, show_in_blog, title
     FROM admin_pages_simple WHERE id = $1`,
    [id]
  );
  if (!pageRows.length) {
    return { ok: false, reason: 'not_found' };
  }
  const page = pageRows[0];

  const media = await deleteMediaForPage(id);
  const manualDeleted = await deleteManualRows(q, id);

  const { rows: delRows } = await q(
    `DELETE FROM admin_pages_simple WHERE id = $1 RETURNING id, slug, format, title`,
    [id]
  );
  if (!delRows.length) {
    return {
      ok: false,
      reason: 'delete_failed',
      page,
      media,
      manualDeleted,
    };
  }
  const deleted = delRows[0];

  let ragRemoved = false;
  if (!opts.skipRag && (!deleted.format || deleted.format === 'html')) {
    try {
      await require('./ragPgvectorService').removeDocument(deleted.id);
      ragRemoved = true;
    } catch (e) {
      logger.warn(`[pageDelete] rag: ${e.message}`);
    }
  }

  let swrCleared = false;
  if (!opts.skipSwrCache) {
    try {
      await require('./feedCacheService').invalidateFeedCaches('page_delete');
      swrCleared = true;
    } catch {
      /* optional */
    }
  }

  return {
    ok: true,
    page: deleted,
    media,
    manualDeleted,
    ragRemoved,
    swrCleared,
  };
}

module.exports = {
  MANUAL_PAGE_ID_TABLES,
  deletePageFully,
  deleteMediaForPage,
};
