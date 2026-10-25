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

const express = require('express');
const router = express.Router();
const db = require('../db');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const ragPgvectorService = require('../services/ragPgvectorService');
const logger = require('../utils/logger');
const { preRenderBlog, publishSeoForPage, removeHtmlForSlug } = require('../scripts/pre-render-blog');
const { attachCoverToPage } = require('../utils/blogCoverUtils');
const axios = require('axios');

const SEO_PUBLISH_TIMEOUT_MS = Number(process.env.SEO_PUBLISH_TIMEOUT_MS || 60000);
const GITEA_SITEMAP_OWNER = process.env.GITEA_SITEMAP_OWNER || 'VC-HB3-Accelerator';
const GITEA_SITEMAP_REPO = process.env.GITEA_SITEMAP_REPO || 'Docs';
const GITEA_SITEMAP_BRANCH = process.env.GITEA_SITEMAP_BRANCH || 'main';
const GITEA_INTERNAL_URL = (process.env.GITEA_INTERNAL_URL || 'http://dapp-gitea:3000').replace(/\/$/, '');


async function withTimeout(promise, ms, label = 'operation') {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Гарантированный SEO HTML после Publish, либо cleanup если страница не для индекса.
 */
async function ensureSeoForPage(page) {
  const slug = page?.slug && String(page.slug).trim();
  const shouldIndex = page
    && page.visibility === 'public'
    && page.status === 'published'
    && slug;

  if (!shouldIndex) {
    if (slug) {
      try {
        removeHtmlForSlug(slug);
      } catch (e) {
        console.warn('[pages] ensureSeoForPage cleanup:', e.message);
      }
    }
    return { ready: false, skipped: true };
  }

  try {
    return await withTimeout(
      publishSeoForPage(page),
      SEO_PUBLISH_TIMEOUT_MS,
      'SEO prerender'
    );
  } catch (error) {
    console.error('[pages] ensureSeoForPage error:', error);
    return {
      ready: false,
      url: null,
      error: error.message || String(error)
    };
  }
}
const FIELDS_TO_EXCLUDE = ['image', 'tags'];

// Проверка и создание общей таблицы для всех админов
async function ensureAdminPagesTable(fields) {
  fields = fields.filter(f => !FIELDS_TO_EXCLUDE.includes(f));
  const tableName = `admin_pages_simple`;
  
  // Получаем ключ шифрования
  // Получаем ключ шифрования через унифицированную утилиту
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  
  // Проверяем, есть ли таблица
  const existsRes = await db.getQuery()(
    `SELECT to_regclass($1) as exists`, [tableName]
  );
  
  if (!existsRes.rows[0].exists) {
    // Формируем SQL для создания таблицы с зашифрованными полями
    let columns = [
      'id SERIAL PRIMARY KEY',
      'author_address_encrypted TEXT NOT NULL', // Зашифрованный адрес автора
      'created_at TIMESTAMP DEFAULT NOW()',
      'updated_at TIMESTAMP DEFAULT NOW()',
      'show_in_blog BOOLEAN DEFAULT FALSE', // Показывать в блоге
      'slug TEXT UNIQUE', // URL-friendly идентификатор для SEO
      'category_id INTEGER', // ID категории
      'parent_id INTEGER', // ID родительской страницы
      'order_index INTEGER DEFAULT 0', // Порядок сортировки
      'nav_path TEXT', // Путь навигации
      'is_index_page BOOLEAN DEFAULT FALSE', // Является ли индексной страницей
      'owner_user_id INTEGER', // Владелец объявления (dataScope own)
      'owner_domain TEXT' // Домен владельца (dataScope domain)
    ];
    for (const field of fields) {
      columns.push(`"${field}_encrypted" TEXT`);
    }
    const sql = `CREATE TABLE ${tableName} (${columns.join(', ')})`;
    await db.getQuery()(sql);
  } else {
    // Проверяем, есть ли все нужные столбцы, и добавляем недостающие
    const colRes = await db.getQuery()(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [tableName]
    );
    const existingCols = colRes.rows.map(r => r.column_name);
    
    // Добавляем поле author_address_encrypted если его нет
    if (!existingCols.includes('author_address_encrypted')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN author_address_encrypted TEXT`
      );
    }
    
    // Добавляем поле show_in_blog если его нет (не зашифрованное поле)
    if (!existingCols.includes('show_in_blog')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN show_in_blog BOOLEAN DEFAULT FALSE`
      );
    }
    
    // Добавляем поле slug если его нет
    if (!existingCols.includes('slug')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN slug TEXT`
      );
      // Создаем уникальный индекс для slug
      try {
        await db.getQuery()(
          `CREATE UNIQUE INDEX IF NOT EXISTS ${tableName}_slug_unique ON ${tableName}(slug) WHERE slug IS NOT NULL`
        );
      } catch (e) {
        // Индекс может уже существовать, игнорируем ошибку
        console.log('[pages] Индекс для slug уже существует или ошибка создания:', e.message);
      }
    }
    
    // Добавляем поле category_id если его нет
    if (!existingCols.includes('category_id')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN category_id INTEGER`
      );
    }
    
    // Добавляем поле parent_id если его нет
    if (!existingCols.includes('parent_id')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN parent_id INTEGER`
      );
    }
    
    // Добавляем поле order_index если его нет
    if (!existingCols.includes('order_index')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN order_index INTEGER DEFAULT 0`
      );
    }
    
    // Добавляем поле nav_path если его нет
    if (!existingCols.includes('nav_path')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN nav_path TEXT`
      );
    }
    
    // Добавляем поле is_index_page если его нет
    if (!existingCols.includes('is_index_page')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN is_index_page BOOLEAN DEFAULT FALSE`
      );
    }

    if (!existingCols.includes('owner_user_id')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN owner_user_id INTEGER`
      );
    }

    if (!existingCols.includes('owner_domain')) {
      await db.getQuery()(
        `ALTER TABLE ${tableName} ADD COLUMN owner_domain TEXT`
      );
    }
    
    for (const field of fields) {
      const encryptedField = `${field}_encrypted`;
      if (!existingCols.includes(encryptedField)) {
        await db.getQuery()(
          `ALTER TABLE ${tableName} ADD COLUMN "${encryptedField}" TEXT`
        );
      }
    }
  }
  return { tableName, encryptionKey };
}

/** Гарантирует owner_user_id / owner_domain на admin_pages_simple (лента ?owner=). */
async function ensurePageOwnerColumns() {
  const tableName = 'admin_pages_simple';
  const existsRes = await db.getQuery()(
    `SELECT to_regclass($1) as exists`,
    [tableName]
  );
  if (!existsRes.rows[0].exists) return;

  await db.getQuery()(`
    ALTER TABLE ${tableName}
    ADD COLUMN IF NOT EXISTS owner_user_id INTEGER
  `);
  await db.getQuery()(`
    ALTER TABLE ${tableName}
    ADD COLUMN IF NOT EXISTS owner_domain TEXT
  `);
}

/**
 * Проверка прав на создание/редактирование страницы (blog + legal scope).
 * @returns {Promise<{ access, pageRow }|null>}
 */
async function assertPageWriteAccess(req, res, { pageRow = null, pageId = null } = {}) {
  if (!req.session?.authenticated || !req.session?.userId) {
    res.status(401).json({ error: 'Требуется аутентификация' });
    return null;
  }

  const blogContentAccess = require('../services/blogContentAccessService');
  const access = await blogContentAccess.resolveViewerAccess(req);
  let row = pageRow;

  if (!row && pageId != null) {
    row = await blogContentAccess.loadPageRow(pageId);
    if (!row) {
      res.status(404).json({ error: 'Page not found' });
      return null;
    }
  }

  if (!blogContentAccess.canWritePage(access, row, req.session.userId)) {
    res.status(403).json({ error: 'Недостаточно прав для этой страницы' });
    return null;
  }

  return { access, pageRow: row };
}

// Конфигурация загрузки файлов для юридических документов
// Храним файлы там, откуда их раздаёт express.static('/uploads', path.join(__dirname, 'uploads'))
const uploadsRoot = path.join(__dirname, '..', 'uploads');
const legalDir = path.join(uploadsRoot, 'legal');
if (!fs.existsSync(legalDir)) {
  try { fs.mkdirSync(legalDir, { recursive: true }); } catch (e) {}
}
// SVG и HTML не принимаем: /uploads раздаётся с нашего домена без CSP
const LEGAL_UPLOAD_EXT_BY_MIME = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
const LEGAL_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, legalDir);
  },
  filename: function (req, file, cb) {
    cb(null, `${crypto.randomUUID()}${LEGAL_UPLOAD_EXT_BY_MIME[file.mimetype]}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: LEGAL_UPLOAD_MAX_BYTES, files: 1 },
  fileFilter: function (req, file, cb) {
    if (LEGAL_UPLOAD_EXT_BY_MIME[file.mimetype]) return cb(null, true);
    const err = new Error('Допустимы только PDF и изображения PNG, JPEG, WebP, GIF');
    err.status = 400;
    return cb(err);
  },
});

// Файл принимаем только от вошедшего; при любом ответе с ошибкой — удаляем
function legalFileUpload(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) return next();
  if (!req.session?.authenticated || !req.session?.userId) {
    return res.status(401).json({ error: 'Требуется аутентификация' });
  }
  return upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'Файл больше 20 МБ' });
      }
      return res.status(err.status || 400).json({ error: err.message || 'Ошибка загрузки файла' });
    }
    if (req.file?.path) {
      const uploadedPath = req.file.path;
      res.on('finish', () => {
        if (res.statusCode >= 400) fs.unlink(uploadedPath, () => {});
      });
    }
    return next();
  });
}

function stripHtml(html) {
  if (!html) return '';
  return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Генерирует URL-friendly slug из текста
 * @param {string} text - Исходный текст
 * @param {number} maxLength - Максимальная длина slug (по умолчанию 100)
 * @returns {string} - Сгенерированный slug
 */
function generateSlug(text, maxLength = 100) {
  if (!text) return '';

  let normalized = String(text)
    .normalize('NFKC')
    // soft hyphen, zero-width chars, BOM
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .toLowerCase()
    .trim();

  return normalized
    // Транслитерация кириллицы в латиницу
    .replace(/[а-яё]/g, (char) => {
      const map = {
        'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo',
        'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
        'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
        'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch',
        'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
      };
      return map[char] || char;
    })
    // Заменяем все не-латинские символы и цифры на дефисы
    .replace(/[^a-z0-9]+/g, '-')
    // Схлопываем повторные дефисы
    .replace(/-+/g, '-')
    // Убираем дефисы в начале и конце
    .replace(/^-+|-+$/g, '')
    // Ограничиваем длину
    .substring(0, maxLength)
    .replace(/-+$/, ''); // Убираем дефис в конце после обрезки
}

/**
 * Сохраняет старый slug как alias на page_id (для редиректов).
 */
async function saveSlugAlias(pageId, oldSlug) {
  const slug = String(oldSlug || '').trim();
  const id = Number(pageId);
  if (!slug || !Number.isInteger(id) || id <= 0) return;

  // Alias не должен совпадать с каноническим slug другой/той же страницы
  const { rows: conflict } = await db.getQuery()(
    `SELECT id FROM admin_pages_simple WHERE slug = $1 LIMIT 1`,
    [slug]
  );
  if (conflict.length) return;

  await db.getQuery()(
    `INSERT INTO admin_page_slug_aliases (slug, page_id)
     VALUES ($1, $2)
     ON CONFLICT (slug) DO UPDATE SET page_id = EXCLUDED.page_id`,
    [slug, id]
  );
}

/**
 * Ищет каноническую страницу по alias-slug.
 */
async function findCanonicalSlugByAlias(aliasSlug) {
  const slug = String(aliasSlug || '').trim();
  if (!slug) return null;

  const { rows } = await db.getQuery()(
    `SELECT a.slug AS alias_slug, p.slug AS canonical_slug, p.id AS page_id
     FROM admin_page_slug_aliases a
     INNER JOIN admin_pages_simple p ON p.id = a.page_id
     WHERE a.slug = $1
     LIMIT 1`,
    [slug]
  );
  return rows[0] || null;
}

async function removePreRenderHtmlForSlug(slug) {
  try {
    removeHtmlForSlug(slug);
  } catch (err) {
    console.warn('[pages] Не удалось удалить pre-render HTML для slug:', slug, err.message);
  }
}

async function decryptPageRow(page) {
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const decryptedPage = { ...page };
  const fieldsToDecrypt = ['title', 'summary', 'content', 'seo', 'settings'];

  for (const field of fieldsToDecrypt) {
    const encryptedField = `${field}_encrypted`;
    if (page[encryptedField]) {
      try {
        const decryptResult = await db.getQuery()(
          `SELECT decrypt_text($1, $2) as ${field}`,
          [page[encryptedField], encryptionKey]
        );
        if (decryptResult.rows[0] && decryptResult.rows[0][field] !== null) {
          decryptedPage[field] = decryptResult.rows[0][field];
        }
      } catch (decryptError) {
        console.warn(`[pages] ошибка расшифровки поля ${field}:`, decryptError.message);
        if (page[field]) {
          decryptedPage[field] = page[field];
        }
      }
    } else if (page[field]) {
      decryptedPage[field] = page[field];
    }
  }

  // seo/settings часто лежат как JSON-строка после decrypt_text
  for (const field of ['seo', 'settings']) {
    if (typeof decryptedPage[field] === 'string') {
      try {
        decryptedPage[field] = JSON.parse(decryptedPage[field]);
      } catch {
        /* keep string */
      }
    }
  }

  return decryptedPage;
}

function sanitizeBlogListItem(page) {
  const { parsePageSeo } = require('../utils/blogCoverUtils');
  const { withListingWatermark } = require('../services/mediaWatermarkService');
  const seo = parsePageSeo(page.seo);
  const ownerId = page.owner_user_id != null ? Number(page.owner_user_id) : null;
  const tags = Array.isArray(page.catalog_tags)
    ? page.catalog_tags.map((t) => String(t || '').trim()).filter(Boolean)
    : [];
  let listingMedia = null;
  try {
    let settings = page.settings;
    if (typeof settings === 'string') {
      try { settings = JSON.parse(settings); } catch { settings = null; }
    }
    const lm = settings && settings.listing_media;
    if (lm && typeof lm === 'object') {
      const photos = Array.isArray(lm.photos)
        ? lm.photos.filter(Boolean).map((u) => withListingWatermark(String(u)))
        : [];
      const video = lm.video ? String(lm.video) : null;
      if (photos.length || video) listingMedia = { photos, video };
    }
  } catch (_) {
    listingMedia = null;
  }
  const coverRaw = page.cover_url || null;
  const coverUrl = coverRaw && page.cover_type !== 'video'
    ? withListingWatermark(coverRaw)
    : coverRaw;
  const ogRaw = seo.og_image || seo.image || null;
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    summary: page.summary,
    category: page.category,
    created_at: page.created_at,
    updated_at: page.updated_at,
    cover_url: coverUrl,
    cover_type: page.cover_type || null,
    og_image: ogRaw ? withListingWatermark(ogRaw) : null,
    reactions: page.reactions || null,
    likes_count: page.likes_count ?? page.reactions?.heart ?? 0,
    comments_count: page.comments_count ?? 0,
    views_count: page.views_count ?? 0,
    preview_comments: page.preview_comments || [],
    is_pinned: Boolean(page.is_pinned),
    pin_position: page.pin_position ?? null,
    // Для UI «Написать/Позвонить»: скрыть кнопки на своём объявлении (не контакт автора)
    owner_user_id: Number.isInteger(ownerId) && ownerId > 0 ? ownerId : null,
    catalog_tags: tags,
    listing_media: listingMedia,
  };
}

/** На полной странице блога — те же ?wm=1 к фото объявления. */
function applyListingWatermarksToPage(page) {
  if (!page || typeof page !== 'object') return page;
  const { withListingWatermark } = require('../services/mediaWatermarkService');
  const out = { ...page };
  let settings = out.settings;
  if (typeof settings === 'string') {
    try { settings = JSON.parse(settings); } catch { settings = null; }
  }
  if (settings && typeof settings === 'object') {
    const lm = settings.listing_media;
    if (lm && typeof lm === 'object') {
      const photos = Array.isArray(lm.photos)
        ? lm.photos.filter(Boolean).map((u) => withListingWatermark(String(u)))
        : [];
      settings = {
        ...settings,
        listing_media: {
          ...lm,
          photos,
          video: lm.video ? String(lm.video) : null,
        },
      };
    }
    out.settings = settings;
  }
  if (out.cover_url && out.cover_type !== 'video') {
    out.cover_url = withListingWatermark(out.cover_url);
  }
  let seo = out.seo;
  if (typeof seo === 'string') {
    try { seo = JSON.parse(seo); } catch { seo = null; }
  }
  if (seo && typeof seo === 'object') {
    seo = { ...seo };
    if (seo.og_image) seo.og_image = withListingWatermark(seo.og_image);
    if (seo.image) seo.image = withListingWatermark(seo.image);
    out.seo = seo;
  }
  return out;
}

async function attachPreviewComments(rows) {
  if (!rows.length) return rows;
  try {
    const blogEngagementService = require('../services/blogEngagementService');
    const pageIds = rows.map((r) => r.id).filter(Boolean);
    const byPage = await blogEngagementService.getPreviewCommentsByPageIds(pageIds, 2);
    return rows.map((row) => ({
      ...row,
      preview_comments: byPage[row.id] || [],
    }));
  } catch (e) {
    return rows.map((row) => ({ ...row, preview_comments: [] }));
  }
}

async function attachEngagementCounts(rows) {
  if (!rows.length) return rows;
  try {
    const pageIds = rows.map((r) => r.id).filter(Boolean);
    if (!pageIds.length) return rows;

    const {
      emptyReactionCounts,
      normalizeReactionType,
    } = require('../utils/blogReactions');

    const { rows: reactionRows } = await db.getQuery()(
      `SELECT page_id, type, COUNT(*)::int AS cnt
       FROM blog_reactions
       WHERE page_id = ANY($1::int[])
       GROUP BY page_id, type`,
      [pageIds]
    );
    const { rows: commentRows } = await db.getQuery()(
      `SELECT page_id, COUNT(*)::int AS cnt
       FROM blog_comments
       WHERE page_id = ANY($1::int[]) AND is_hidden = FALSE
       GROUP BY page_id`,
      [pageIds]
    );

    const reactionsByPage = {};
    for (const row of reactionRows) {
      const key = normalizeReactionType(row.type);
      if (!key) continue;
      if (!reactionsByPage[row.page_id]) {
        reactionsByPage[row.page_id] = emptyReactionCounts();
      }
      reactionsByPage[row.page_id][key] += row.cnt;
    }

    const commentsMap = Object.fromEntries(commentRows.map((r) => [r.page_id, r.cnt]));

    return rows.map((row) => {
      const reactions = reactionsByPage[row.id] || emptyReactionCounts();
      return {
        ...row,
        reactions,
        likes_count: reactions.heart || 0,
        comments_count: commentsMap[row.id] || 0,
        views_count: row.views_count ?? 0,
      };
    });
  } catch (e) {
    const { emptyReactionCounts } = require('../utils/blogReactions');
    return rows.map((row) => ({
      ...row,
      reactions: emptyReactionCounts(),
      likes_count: 0,
      comments_count: 0,
      views_count: row.views_count ?? 0,
    }));
  }
}

/**
 * Генерирует уникальный slug, проверяя существование в БД
 * @param {string} title - Заголовок страницы
 * @param {number} pageId - ID страницы (для исключения при проверке уникальности)
 * @param {string} tableName - Имя таблицы
 * @returns {Promise<string>} - Уникальный slug
 */
async function generateUniqueSlug(title, pageId, tableName) {
  let baseSlug = generateSlug(title);
  if (!baseSlug) {
    // Если slug пустой, используем id
    baseSlug = `page-${pageId || Date.now()}`;
  }
  
  let slug = baseSlug;
  let counter = 1;
  
  // Проверяем уникальность (канонические slug + aliases)
  while (true) {
    let query = `SELECT id FROM ${tableName} WHERE slug = $1`;
    const params = [slug];
    
    // Если это редактирование, исключаем текущую страницу
    if (pageId) {
      query += ` AND id != $2`;
      params.push(pageId);
    }
    
    const result = await db.getQuery()(query, params);

    let aliasTaken = false;
    try {
      const aliasParams = pageId ? [slug, pageId] : [slug];
      const aliasSql = pageId
        ? `SELECT id FROM admin_page_slug_aliases WHERE slug = $1 AND page_id != $2 LIMIT 1`
        : `SELECT id FROM admin_page_slug_aliases WHERE slug = $1 LIMIT 1`;
      const aliasResult = await db.getQuery()(aliasSql, aliasParams);
      aliasTaken = aliasResult.rows.length > 0;
    } catch (e) {
      // таблица aliases может ещё не существовать на старых инстансах
      aliasTaken = false;
    }
    
    if (result.rows.length === 0 && !aliasTaken) {
      // Slug уникален
      return slug;
    }
    
    // Slug уже существует, добавляем номер
    slug = `${baseSlug}-${counter}`;
    counter++;
    
    // Защита от бесконечного цикла
    if (counter > 1000) {
      slug = `${baseSlug}-${Date.now()}`;
      break;
    }
  }
  
  return slug;
}

/**
 * Проставляет уникальный slug страницам без slug (нужно для SEO URL и prerender).
 */
async function ensureMissingSlugs(rows, tableName) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  for (const row of rows) {
    if (!row || row.id == null) continue;
    if (row.slug && typeof row.slug === 'string' && row.slug.trim() !== '') {
      row.slug = row.slug.trim();
      continue;
    }
    try {
      let title = row.title;
      if ((!title || !String(title).trim()) && (row.title_encrypted || row.content_encrypted)) {
        try {
          const decrypted = await decryptPageRow(row);
          title = decrypted.title || title;
        } catch (_) { /* keep title */ }
      }
      title = title || `page-${row.id}`;
      const newSlug = await generateUniqueSlug(title, row.id, tableName);
      await db.getQuery()(
        `UPDATE ${tableName} SET slug = $1 WHERE id = $2 AND (slug IS NULL OR TRIM(COALESCE(slug, '')) = '')`,
        [newSlug, row.id]
      );
      row.slug = newSlug;
      console.log(`[pages] ensureMissingSlugs: id=${row.id} → "${newSlug}"`);
    } catch (err) {
      console.warn(`[pages] ensureMissingSlugs: id=${row.id}:`, err.message);
      row.slug = `page-${row.id}`;
    }
  }
  return rows;
}

/**
 * Публичные .md из Gitea Docs для sitemap (src/branch URL).
 */
async function fetchGiteaDocsMarkdownPaths() {
  const owner = GITEA_SITEMAP_OWNER;
  const repo = GITEA_SITEMAP_REPO;
  const branch = GITEA_SITEMAP_BRANCH;
  const url = `${GITEA_INTERNAL_URL}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  try {
    const { data } = await axios.get(url, { timeout: 15000, validateStatus: () => true });
    if (!data || !Array.isArray(data.tree)) {
      console.warn('[pages] Gitea Docs tree: неожиданный ответ', data && data.message);
      return [];
    }
    return data.tree
      .filter((t) => t && t.type === 'blob' && typeof t.path === 'string' && /\.md$/i.test(t.path))
      .map((t) => t.path);
  } catch (err) {
    console.warn('[pages] Gitea Docs tree fetch failed:', err.message);
    return [];
  }
}

// Создать страницу (только для админа)
router.post('/', legalFileUpload, async (req, res) => {
  console.log('[pages] POST /: Начало обработки запроса на создание страницы');
  console.log('[pages] POST /: Content-Type:', req.headers['content-type']);
  console.log('[pages] POST /: req.body тип:', typeof req.body);
  console.log('[pages] POST /: req.body ключи:', req.body ? Object.keys(req.body) : 'req.body пуст');
  console.log('[pages] POST /: req.body содержимое:', JSON.stringify(req.body || {}, null, 2).substring(0, 500));
  console.log('[pages] POST /: req.file:', req.file ? { name: req.file.originalname, size: req.file.size } : 'нет файла');
  
  try {
    const writeCtx = await assertPageWriteAccess(req, res);
    if (!writeCtx) return;
    await ensurePageOwnerColumns();
    const { access } = writeCtx;

    const blogContentAccess = require('../services/blogContentAccessService');
    const authorAddress = await blogContentAccess.resolveAuthorAddress(req);
    if (!authorAddress) {
      return res.status(403).json({ error: 'Не удалось определить автора страницы' });
    }
    
    console.log('[pages] POST /: Права доступа подтверждены, dataScope:', access.dataScope);
    
    const tableName = `admin_pages_simple`;

    // Собираем данные страницы
    const bodyRaw = req.body || {};
    
    // Проверяем, что body не пустой
    if (!bodyRaw || Object.keys(bodyRaw).length === 0) {
      console.error('[pages] POST /: req.body пуст или не определен');
      return res.status(400).json({ 
        error: 'Отсутствуют данные страницы',
        message: 'Тело запроса пустое. Проверьте Content-Type и формат данных.'
      });
    }
    
    // Обрабатываем required_permission: если это пустая строка или 'null', устанавливаем null
    let requiredPermission = null;
    if (bodyRaw.required_permission) {
      const perm = String(bodyRaw.required_permission).trim();
      requiredPermission = (perm && perm !== 'null' && perm !== '') ? perm : null;
    }
    
    // Обрабатываем JSON поля (seo, settings) - могут прийти как строка из FormData
    let seoValue = null;
    if (bodyRaw.seo) {
      if (typeof bodyRaw.seo === 'string') {
        try {
          seoValue = JSON.parse(bodyRaw.seo);
        } catch (e) {
          seoValue = bodyRaw.seo.trim() ? bodyRaw.seo : null;
        }
      } else if (typeof bodyRaw.seo === 'object') {
        seoValue = bodyRaw.seo;
      }
    }
    
    let settingsValue = null;
    if (bodyRaw.settings) {
      if (typeof bodyRaw.settings === 'string') {
        try {
          settingsValue = JSON.parse(bodyRaw.settings);
        } catch (e) {
          settingsValue = bodyRaw.settings.trim() ? bodyRaw.settings : null;
        }
      } else if (typeof bodyRaw.settings === 'object') {
        settingsValue = bodyRaw.settings;
      }
    }
    
    const pageData = {
      title: bodyRaw.title || '',
      summary: bodyRaw.summary || '',
      content: bodyRaw.content || '',
      seo: seoValue,
      status: bodyRaw.status || 'draft',
      settings: settingsValue,
      visibility: bodyRaw.visibility || 'public',
      required_permission: requiredPermission,
      format: bodyRaw.format || (req.file ? (req.file.mimetype?.startsWith('image/') ? 'image' : 'pdf') : 'html'),
      mime_type: req.file ? (req.file.mimetype || null) : (bodyRaw.mime_type || (bodyRaw.format === 'html' ? 'text/html' : null)),
      storage_type: req.file ? 'file' : (bodyRaw.storage_type || 'embedded'),
      file_path: req.file ? path.join('/uploads', 'legal', path.basename(req.file.path)) : (bodyRaw.file_path || null),
      size_bytes: req.file ? req.file.size : (bodyRaw.size_bytes || null),
      checksum: bodyRaw.checksum || null,
      // Нормализуем категорию: приводим к нижнему регистру для консистентности
      category: (bodyRaw.category && String(bodyRaw.category).trim()) ? String(bodyRaw.category).trim().toLowerCase() : null,
      // Обрабатываем category_id: может быть null или числом
      category_id: (bodyRaw.category_id && bodyRaw.category_id !== 'null' && bodyRaw.category_id !== '') 
        ? (() => { const parsed = parseInt(bodyRaw.category_id); return isNaN(parsed) ? null : parsed; })()
        : null,
      // Обрабатываем parent_id: может быть null или числом
      parent_id: (bodyRaw.parent_id && bodyRaw.parent_id !== 'null' && bodyRaw.parent_id !== '') 
        ? (() => { const parsed = parseInt(bodyRaw.parent_id); return isNaN(parsed) ? null : parsed; })()
        : null,
      // Обрабатываем order_index: должно быть числом
      order_index: (bodyRaw.order_index && bodyRaw.order_index !== 'null' && bodyRaw.order_index !== '') 
        ? (() => { const parsed = parseInt(bodyRaw.order_index); return isNaN(parsed) ? 0 : parsed; })()
        : 0,
      nav_path: bodyRaw.nav_path || null,
      is_index_page: bodyRaw.is_index_page === true || bodyRaw.is_index_page === 'true',
      show_in_blog: bodyRaw.show_in_blog === true || bodyRaw.show_in_blog === 'true' || bodyRaw.show_in_blog === true,
      owner_user_id: req.session.userId,
      owner_domain: access.domain || null,
    };

    const submitForReview = bodyRaw.submit_for_review === true
      || bodyRaw.submit_for_review === 'true'
      || bodyRaw.submitForReview === true;
    if (blogContentAccess.canPublishDirectly(access)) {
      pageData.status = blogContentAccess.normalizePageStatus(bodyRaw.status || 'published', {
        allowPublished: true,
      });
    } else {
      pageData.status = blogContentAccess.resolveAuthorWriteStatus(bodyRaw.status, { submitForReview });
      // Own-author public blog posts go through moderation
      if (pageData.visibility === 'public' && pageData.show_in_blog && submitForReview) {
        pageData.status = blogContentAccess.PAGE_STATUSES.PENDING;
      }
    }

    console.log('[pages] POST /: Создание страницы, данные:', {
      title: pageData.title,
      visibility: pageData.visibility,
      required_permission: pageData.required_permission,
      status: pageData.status,
      format: pageData.format
    });

    // Генерируем slug из заголовка (если не передан вручную)
    let slug = bodyRaw.slug && bodyRaw.slug.trim()
      ? await generateUniqueSlug(bodyRaw.slug.trim(), null, tableName)
      : await generateUniqueSlug(pageData.title, null, tableName);
    
    // Добавляем slug в pageData
    pageData.slug = slug;

    // Формируем SQL для вставки данных (включаем все поля, даже null)
    // Фильтруем только undefined, null значения включаем (они допустимы в БД)
    const dataEntries = Object.entries(pageData).filter(([k, v]) => {
      // Исключаем только undefined, null и пустые строки для некоторых полей допустимы
      return v !== undefined;
    });
    
    const colNames = ['author_address', ...dataEntries.map(([k]) => k)].join(', ');
    const values = [authorAddress, ...dataEntries.map(([, v]) => v)];
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    const sql = `INSERT INTO ${tableName} (${colNames}) VALUES (${placeholders}) RETURNING *`;
    
    console.log('[pages] POST /: SQL запрос:', sql.substring(0, 300) + '...');
    console.log('[pages] POST /: Количество параметров:', values.length);
    console.log('[pages] POST /: Колонки:', colNames);
    console.log('[pages] POST /: Значения (первые 5):', values.slice(0, 5).map(v => v === null ? 'NULL' : (typeof v === 'string' ? v.substring(0, 50) : v)));
    
    // Проверяем, что ответ еще не был отправлен перед запросом к БД
    if (res.headersSent || res.destroyed) {
      console.error('[pages] POST /: Ответ уже отправлен перед запросом к БД');
      return;
    }
    
    console.log('[pages] POST /: Выполнение SQL запроса к БД...');
    let rows;
    try {
      const result = await db.getQuery()(sql, values);
      rows = result.rows;
      console.log('[pages] POST /: SQL запрос выполнен успешно, создана страница с ID:', rows[0]?.id);
    } catch (dbError) {
      console.error('[pages] POST /: Ошибка БД при выполнении SQL:', dbError);
      console.error('[pages] POST /: Код ошибки БД:', dbError.code);
      console.error('[pages] POST /: Сообщение БД:', dbError.message);
      console.error('[pages] POST /: Детали БД:', dbError.detail);
      throw dbError;
    }
    const created = rows[0];

    // Проверяем еще раз перед отправкой ответа
    if (res.headersSent || res.destroyed) {
      console.error('[pages] POST /: Ответ уже отправлен после запроса к БД');
      return;
    }

    // Индексация выполняется ТОЛЬКО вручную через кнопку "Индекс" (POST /:id/reindex)
    // Автоматическая индексация при создании отключена

    // Pre-render SEO HTML синхронно до ответа Publish
    let seo = { ready: false, skipped: true };
    if (created.visibility === 'public' &&
        created.status === 'published' &&
        created.slug &&
        typeof created.slug === 'string' &&
        created.slug.trim() !== '') {
      seo = await ensureSeoForPage(created);
    }

    let feed_filter_ids = [];
    let feed_filter_error;
    if (Object.prototype.hasOwnProperty.call(bodyRaw, 'feed_filter_ids')) {
      try {
        const blogFeedService = require('../services/blogFeedService');
        let rawIds = bodyRaw.feed_filter_ids;
        if (typeof rawIds === 'string') {
          try {
            rawIds = JSON.parse(rawIds);
          } catch {
            rawIds = rawIds.split(',').map((s) => s.trim()).filter(Boolean);
          }
        }
        feed_filter_ids = await blogFeedService.setPageFilterIds(created.id, rawIds);
      } catch (filterErr) {
        console.warn('[pages] POST: sync feed filters:', filterErr.message);
        feed_filter_ids = [];
        feed_filter_error = filterErr.message;
      }
    }

    let catalogMeta = { catalog_section_id: null, catalog_attrs: [] };
    let catalog_terms_error;
    if (
      Object.prototype.hasOwnProperty.call(bodyRaw, 'catalog_section_id')
      || Object.prototype.hasOwnProperty.call(bodyRaw, 'catalog_attrs')
      || Object.prototype.hasOwnProperty.call(bodyRaw, 'catalog_terms')
      || Object.prototype.hasOwnProperty.call(bodyRaw, 'catalog_term_ids')
    ) {
      try {
        const catalogFilters = require('../services/catalogFiltersService');
        let attrs = bodyRaw.catalog_attrs;
        if (typeof attrs === 'string') {
          try { attrs = JSON.parse(attrs); } catch { attrs = []; }
        }
        catalogMeta = await catalogFilters.applyEntityCatalogPayload('page', created.id, {
          catalog_section_id: bodyRaw.catalog_section_id || null,
          catalog_attrs: attrs || [],
        });
      } catch (termErr) {
        console.warn('[pages] POST: sync catalog attrs:', termErr.message);
        catalogMeta = { catalog_section_id: null, catalog_attrs: [] };
        catalog_terms_error = termErr.message;
      }
    }

    const createResponse = {
      ...created,
      seoHtml: seo,
      feed_filter_ids,
      catalog_section_id: catalogMeta.catalog_section_id,
      catalog_section: catalogMeta.catalog_section || null,
      catalog_attrs: catalogMeta.catalog_attrs || [],
    };
    if (feed_filter_error) {
      createResponse.feed_filter_error = feed_filter_error;
    }
    if (catalog_terms_error) {
      createResponse.catalog_terms_error = catalog_terms_error;
    }
    if (created.status === 'published' && created.show_in_blog) {
      try {
        const blogSubscriptionService = require('../services/blogSubscriptionService');
        blogSubscriptionService.enqueueNotifyForPage(created.id).catch((e) => {
          console.warn('[pages] POST subscription notify:', e.message);
        });
      } catch (notifyErr) {
        console.warn('[pages] POST subscription notify:', notifyErr.message);
      }
    }
    res.json(createResponse);
  } catch (error) {
    console.error('[pages] Ошибка при создании страницы:', error);
    console.error('[pages] Стек ошибки:', error.stack);
    console.error('[pages] Код ошибки:', error.code);
    console.error('[pages] Сообщение ошибки:', error.message);
    
    // Если ответ уже отправлен, не пытаемся отправлять ошибку
    if (res.headersSent || res.destroyed) {
      console.error('[pages] POST /: Ответ уже отправлен в catch блоке');
      return;
    }
    
    // Определяем статус код на основе типа ошибки
    let statusCode = 500;
    let errorMessage = 'Ошибка при создании страницы';
    
    if (error.message && error.message.includes('timeout exceeded when trying to connect')) {
      statusCode = 503; // Service Unavailable
      errorMessage = 'Ошибка подключения к базе данных. Попробуйте позже.';
    } else if (error.code === '23505') { // PostgreSQL unique violation
      statusCode = 409; // Conflict
      errorMessage = 'Страница с такими данными уже существует';
    } else if (error.code === '23502') { // PostgreSQL not null violation
      statusCode = 400; // Bad Request
      errorMessage = 'Отсутствует обязательное поле: ' + (error.column || 'неизвестно');
    } else if (error.code === '42703') { // PostgreSQL undefined column
      statusCode = 400; // Bad Request
      errorMessage = 'Неверное поле в запросе: ' + (error.message || 'неизвестно');
    } else if (error.message) {
      errorMessage = error.message;
    }
    
    res.status(statusCode).json({
      success: false,
      error: errorMessage,
      message: errorMessage
    });
  }
});

// Получить все страницы админов
router.get('/', async (req, res) => {
  if (!req.session?.authenticated || !req.session?.userId) {
    return res.status(401).json({ error: 'Требуется аутентификация' });
  }

  const blogContentAccess = require('../services/blogContentAccessService');
  const access = await blogContentAccess.resolveViewerAccess(req);
  if (!blogContentAccess.canListPages(access)) {
    return res.status(403).json({ error: 'Only admin can view pages' });
  }
  
  const tableName = `admin_pages_simple`;
  
  const existsRes = await db.getQuery()(
    `SELECT to_regclass($1) as exists`, [tableName]
  );
  if (!existsRes.rows[0].exists) return res.json([]);
  
  const where = [];
  const params = [];
  let idx = 1;

  const accessResolver = require('../services/accessResolverService');
  const mine = req.query.mine === '1' || req.query.mine === 'true' || req.query.mine === true;
  if (mine) {
    where.push(`owner_user_id = $${idx++}`);
    params.push(req.session.userId);
  } else {
    const profileOwnerId = accessResolver.parseProfileOwnerId(req.query.owner);
    if (profileOwnerId) {
      const gate = await accessResolver.assertCanAccessProfileOwnedData(req.session.userId, profileOwnerId);
      if (!gate.ok) {
        return res.status(gate.status || 403).json({ error: gate.error || 'Forbidden' });
      }
      where.push(`owner_user_id = $${idx++}`);
      params.push(profileOwnerId);
    } else if (!blogContentAccess.canManageLegalGlobal(access)) {
      idx = blogContentAccess.appendPagesScopeWhere(access, req.session.userId, where, params, idx);
    }
  }

  const statusFilter = String(req.query.status || '').trim().toLowerCase();
  if (statusFilter && ['draft', 'pending', 'published', 'rejected'].includes(statusFilter)) {
    where.push(`status = $${idx++}`);
    params.push(statusFilter);
  }

  const showBlogRaw = String(req.query.show_in_blog || req.query.showInBlog || '').trim().toLowerCase();
  if (showBlogRaw === '1' || showBlogRaw === 'true') {
    where.push(`show_in_blog = TRUE`);
  } else if (showBlogRaw === '0' || showBlogRaw === 'false') {
    where.push(`(show_in_blog IS NULL OR show_in_blog = FALSE)`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.getQuery()(`
    SELECT * FROM ${tableName}
    ${whereClause}
    ORDER BY created_at DESC
  `, params);

  if (mine) {
    const decrypted = [];
    for (const row of rows) {
      try {
        decrypted.push(await decryptPageRow(row));
      } catch {
        decrypted.push(row);
      }
    }
    return res.json(decrypted);
  }

  res.json(rows);
});

// Создать категорию (global legal docs — platform editor)
async function assertLegalGlobalAccess(req, res) {
  if (!req.session?.authenticated || !req.session?.userId) {
    res.status(401).json({ error: 'Требуется аутентификация' });
    return null;
  }
  const blogContentAccess = require('../services/blogContentAccessService');
  const access = await blogContentAccess.resolveViewerAccess(req);
  if (!blogContentAccess.canManageLegalGlobal(access)) {
    res.status(403).json({ error: 'Only admin can manage categories' });
    return null;
  }
  const authorAddress = await blogContentAccess.resolveAuthorAddress(req);
  return { access, authorAddress };
}

// ========== РОУТЫ ДЛЯ КАТЕГОРИЙ (должны быть ПЕРЕД параметрическими роутами типа /:id) ==========

// Создать категорию
router.post('/categories', async (req, res) => {
  const legalCtx = await assertLegalGlobalAccess(req, res);
  if (!legalCtx) return;
  
  try {
    const { name, display_name, description, order_index } = req.body;
    
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Название категории обязательно' });
    }
    
    const normalizedName = name.trim().toLowerCase();
    const displayName = display_name || name.trim();
    
    // Проверяем, не существует ли уже категория с таким названием
    const existsRes = await db.getQuery()(
      `SELECT id FROM document_categories WHERE name = $1`,
      [normalizedName]
    );
    
    if (existsRes.rows.length > 0) {
      return res.status(409).json({ error: 'Категория с таким названием уже существует' });
    }
    
    // Создаем категорию
    const { rows } = await db.getQuery()(
      `INSERT INTO document_categories (name, display_name, description, order_index, author_address)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [normalizedName, displayName, description || null, order_index || 0, legalCtx.authorAddress]
    );
    
    console.log(`[pages] POST /categories: создана категория "${normalizedName}"`);
    res.json(rows[0]);
  } catch (error) {
    console.error('[pages] Ошибка создания категории:', error);
    // Если таблица не существует, возвращаем успех (для обратной совместимости)
    if (error.message.includes('does not exist') || error.message.includes('relation')) {
      console.warn('[pages] Таблица document_categories не существует, пропускаем создание');
      res.json({ name: req.body.name.trim().toLowerCase(), display_name: req.body.name.trim() });
    } else {
      res.status(500).json({ error: 'Ошибка создания категории: ' + error.message });
    }
  }
});

// Удалить категорию
router.delete('/categories/:name', async (req, res) => {
  const legalCtx = await assertLegalGlobalAccess(req, res);
  if (!legalCtx) return;
  
  try {
    const categoryName = decodeURIComponent(req.params.name).toLowerCase();
    
    if (categoryName === 'uncategorized') {
      return res.status(400).json({ error: 'Нельзя удалить категорию "Без категории"' });
    }
    
    // Удаляем категорию
    const { rows } = await db.getQuery()(
      `DELETE FROM document_categories WHERE name = $1 RETURNING *`,
      [categoryName]
    );
    
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Категория не найдена' });
    }
    
    console.log(`[pages] DELETE /categories/:name: удалена категория "${categoryName}"`);
    res.json({ success: true, deleted: rows[0] });
  } catch (error) {
    console.error('[pages] Ошибка удаления категории:', error);
    // Если таблица не существует, возвращаем успех (для обратной совместимости)
    if (error.message.includes('does not exist') || error.message.includes('relation')) {
      console.warn('[pages] Таблица document_categories не существует, пропускаем удаление');
      res.json({ success: true });
    } else {
      res.status(500).json({ error: 'Ошибка удаления категории: ' + error.message });
    }
  }
});

// Получить список всех категорий (для выпадающего списка)
router.get('/categories', async (req, res) => {
  try {
    // Сначала пытаемся получить категории из таблицы document_categories
    try {
      const categoriesRes = await db.getQuery()(
        `SELECT name, display_name FROM document_categories ORDER BY order_index, created_at`
      );
      if (categoriesRes.rows.length > 0) {
        const categories = categoriesRes.rows.map(row => row.name);
        return res.json(categories);
      }
    } catch (err) {
      console.warn('[pages] Таблица document_categories не существует, используем старый метод');
    }
    
    // Fallback: получаем категории из документов
    const tableName = `admin_pages_simple`;
    
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.json([]);
    }
    
    // Получаем уникальные категории из опубликованных публичных страниц
    const { rows } = await db.getQuery()(`
      SELECT DISTINCT category
      FROM ${tableName}
      WHERE visibility = 'public' 
        AND status = 'published'
        AND category IS NOT NULL
        AND category != ''
      ORDER BY category ASC
    `);
    
    const categories = rows.map(row => row.category).filter(Boolean);
    res.json(categories);
  } catch (error) {
    console.error('Ошибка получения категорий:', error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// ========== КОНЕЦ РОУТОВ ДЛЯ КАТЕГОРИЙ ==========

// Получить одну страницу по id (с проверкой прав доступа)
router.get('/:id', async (req, res) => {
  try {
    // Если пользователь не авторизован, проверяем параметры для автоматической авторизации
    if (!req.session || !req.session.authenticated) {
      const telegramId = req.query.telegramId;
      const email = req.query.email;
      
      // Пытаемся автоматически авторизовать пользователя через Telegram/Email
      if (telegramId || email) {
        const identityService = require('../services/identity-service');
        const authService = require('../services/auth-service');
        
        let user = null;
        if (telegramId) {
          user = await identityService.findUserByIdentity('telegram', telegramId);
        } else if (email) {
          user = await identityService.findUserByIdentity('email', email);
        }
        
        if (user) {
          // Автоматически создаем сессию для пользователя
          req.session.userId = user.id;
          req.session.authenticated = true;
          if (telegramId) {
            req.session.telegramId = telegramId;
            req.session.authType = 'telegram';
          } else if (email) {
            req.session.email = email;
            req.session.authType = 'email';
          }
          
          // Проверяем, есть ли у пользователя связанный кошелек
          const { getLinkedWallet } = require('../services/wallet-service');
          const linkedWallet = await getLinkedWallet(user.id);
          
          if (linkedWallet) {
            // Если есть кошелек - проверяем токены и определяем роль по балансу
            try {
              req.session.address = linkedWallet;
              const userAccessLevel = await authService.getUserAccessLevel(linkedWallet);
              req.session.userAccessLevel = userAccessLevel;
              logger.info(`[pages/:id] Автоматическая авторизация с кошельком: ${telegramId ? 'telegram' : 'email'}, user: ${user.id}, wallet: ${linkedWallet}, role: ${userAccessLevel.level}`);
            } catch (walletError) {
              // Если ошибка при проверке токенов, используем роль из БД
              logger.warn(`[pages/:id] Ошибка проверки токенов для кошелька ${linkedWallet}, используем роль из БД:`, walletError);
              req.session.userAccessLevel = { 
                level: user.role || 'user', 
                tokenCount: 0, 
                hasAccess: true 
              };
            }
          } else {
            // Если кошелька нет - используем роль из БД
            req.session.userAccessLevel = { 
              level: user.role || 'user', 
              tokenCount: 0, 
              hasAccess: true 
            };
            logger.info(`[pages/:id] Автоматическая авторизация без кошелька: ${telegramId ? 'telegram' : 'email'}, user: ${user.id}, role: ${user.role || 'user'}`);
          }
          
          await req.session.save();
        } else {
          return res.status(401).json({ error: 'Требуется аутентификация' });
        }
      } else {
        return res.status(401).json({ error: 'Требуется аутентификация' });
      }
    }
    
    const tableName = `admin_pages_simple`;
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    if (!existsRes.rows[0].exists) return res.status(404).json({ error: 'Page table not found' });
    
    const { rows } = await db.getQuery()(
      `SELECT * FROM ${tableName} WHERE id = $1`, 
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Page not found' });
    
    const page = rows[0];

    try {
      const blogFeedService = require('../services/blogFeedService');
      page.feed_filter_ids = await blogFeedService.getPageFilterIds(page.id);
    } catch (e) {
      page.feed_filter_ids = [];
    }

    try {
      const catalogFilters = require('../services/catalogFiltersService');
      const cat = await catalogFilters.getPageCatalog(page.id);
      page.catalog_section_id = cat.catalog_section_id;
      page.catalog_section = cat.catalog_section;
      page.catalog_attrs = cat.catalog_attrs;
    } catch (e) {
      page.catalog_section_id = null;
      page.catalog_section = null;
      page.catalog_attrs = [];
    }
    
    // Проверяем доступ к странице в зависимости от её видимости
    // authService уже объявлен выше при автоматической авторизации, используем его
    let role = 'user';
    let userAccessLevel = { level: 'user', tokenCount: 0, hasAccess: true };
    
    // Используем userAccessLevel из сессии, если он уже установлен (при автоматической авторизации)
    if (req.session.userAccessLevel) {
      userAccessLevel = req.session.userAccessLevel;
      role = userAccessLevel.level;
    } else if (req.session.address) {
      // Для пользователей с кошельком проверяем токены
      const authService = require('../services/auth-service');
      userAccessLevel = await authService.getUserAccessLevel(req.session.address);
      role = userAccessLevel.level;
    } else if (req.session.userId) {
      // Для Telegram/Email пользователей без кошелька используем роль из БД
      const roleResult = await db.getQuery()('SELECT role FROM users WHERE id = $1', [
        req.session.userId,
      ]);
      
      if (roleResult.rows.length > 0) {
        role = roleResult.rows[0].role;
        // Преобразуем роль в формат userAccessLevel
        if (role === 'editor') {
          userAccessLevel = { level: 'editor', tokenCount: 5999998, hasAccess: true };
        } else if (role === 'readonly') {
          userAccessLevel = { level: 'readonly', tokenCount: 100, hasAccess: true };
        } else {
          // Для роли 'user' даем доступ к внутренним документам
          userAccessLevel = { level: 'user', tokenCount: 0, hasAccess: true };
        }
      }
    }
    
    // Публичные страницы доступны всем
    if (page.visibility === 'public' && page.status === 'published') {
      return res.json(page);
    }

    // Автор / модератор видят свои draft|pending|rejected
    try {
      const blogContentAccess = require('../services/blogContentAccessService');
      const access = await blogContentAccess.resolveViewerAccess(req);
      if (
        access
        && (
          blogContentAccess.canWritePage(access, page, req.session.userId)
          || blogContentAccess.canApprovePublications(access)
        )
      ) {
        return res.json(page);
      }
    } catch (scopeErr) {
      console.warn('[pages] GET /:id scope check:', scopeErr.message);
    }
    
    // Внутренние страницы требуют проверки прав
    if (page.visibility === 'internal') {
      // Редактор видит все внутренние страницы (включая черновики)
      if (role === 'editor') {
        return res.json(page);
      }
      
      // Обычные пользователи видят только опубликованные внутренние страницы
      if (page.status !== 'published') {
        return res.status(403).json({ error: 'Доступ запрещен: страница не опубликована' });
      }
      
      // Если у страницы указан required_permission, проверяем права пользователя
      if (page.required_permission) {
        const { PERMISSIONS, hasPermission } = require('../shared/permissions');
        // Проверяем права доступа пользователя
        // VIEW_BASIC_DOCS доступно всем аутентифицированным пользователям (user, readonly, editor)
        // VIEW_LEGAL_DOCS требует readonly или editor
        // MANAGE_LEGAL_DOCS требует editor
        if (page.required_permission === PERMISSIONS.VIEW_BASIC_DOCS && !hasPermission(role, PERMISSIONS.VIEW_BASIC_DOCS)) {
          return res.status(403).json({ error: 'Доступ запрещен: требуется авторизация' });
        }
        if (page.required_permission === PERMISSIONS.VIEW_LEGAL_DOCS && !hasPermission(role, PERMISSIONS.VIEW_LEGAL_DOCS)) {
          return res.status(403).json({ error: 'Доступ запрещен: требуются права читателя' });
        }
        if (page.required_permission === PERMISSIONS.MANAGE_LEGAL_DOCS && !hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS)) {
          return res.status(403).json({ error: 'Доступ запрещен: требуются права редактора' });
        }
      }
      
      // Если required_permission не указан или права проверены, возвращаем страницу
      return res.json(page);
    }
    
    // Для всех остальных случаев (например, draft публичных страниц) требуется роль редактора
    if (role !== 'editor') {
      return res.status(403).json({ error: 'Доступ запрещен: требуются права редактора' });
    }
    
    res.json(page);
  } catch (error) {
    console.error('[pages] Ошибка получения страницы:', error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Одобрить пост → published (публичный /blog)
router.post('/:id/approve', async (req, res) => {
  try {
    if (!req.session?.authenticated || !req.session?.userId) {
      return res.status(401).json({ error: 'Требуется аутентификация' });
    }
    const blogContentAccess = require('../services/blogContentAccessService');
    const access = await blogContentAccess.resolveViewerAccess(req);
    if (!blogContentAccess.canApprovePublications(access)) {
      return res.status(403).json({ error: 'Недостаточно прав для модерации' });
    }
    await ensurePageOwnerColumns();
    const page = await blogContentAccess.loadPageRow(req.params.id);
    if (!page) return res.status(404).json({ error: 'Page not found' });
    if (!blogContentAccess.pageMatchesScope(access, page, req.session.userId)
      && !blogContentAccess.canManageLegalGlobal(access)) {
      return res.status(403).json({ error: 'Страница вне вашей зоны модерации' });
    }
    if (page.status !== blogContentAccess.PAGE_STATUSES.PENDING) {
      return res.status(409).json({ error: 'На публикацию можно отправить только материалы со статусом «на проверке»' });
    }

    const { rows } = await db.getQuery()(
      `UPDATE admin_pages_simple
       SET status = $2, updated_at = NOW()
       WHERE id = $1 AND status = $3
       RETURNING *`,
      [page.id, blogContentAccess.PAGE_STATUSES.PUBLISHED, blogContentAccess.PAGE_STATUSES.PENDING]
    );
    if (!rows[0]) {
      return res.status(409).json({ error: 'Статус уже изменился — обновите очередь' });
    }
    const updated = rows[0];
    try {
      await ensureSeoForPage(updated);
    } catch (seoErr) {
      console.warn('[pages] approve SEO:', seoErr.message);
    }
    try {
      const blogSubscriptionService = require('../services/blogSubscriptionService');
      blogSubscriptionService.enqueueNotifyForPage(updated.id).catch((e) => {
        console.warn('[pages] approve subscription notify:', e.message);
      });
    } catch (notifyErr) {
      console.warn('[pages] approve subscription notify:', notifyErr.message);
    }
    res.json(updated);
  } catch (error) {
    console.error('[pages] approve:', error);
    res.status(500).json({ error: error.message || 'Ошибка модерации' });
  }
});

// Вернуть на редактирование
router.post('/:id/return', async (req, res) => {
  try {
    if (!req.session?.authenticated || !req.session?.userId) {
      return res.status(401).json({ error: 'Требуется аутентификация' });
    }
    const blogContentAccess = require('../services/blogContentAccessService');
    const access = await blogContentAccess.resolveViewerAccess(req);
    if (!blogContentAccess.canApprovePublications(access)) {
      return res.status(403).json({ error: 'Недостаточно прав для модерации' });
    }
    const page = await blogContentAccess.loadPageRow(req.params.id);
    if (!page) return res.status(404).json({ error: 'Page not found' });
    if (!blogContentAccess.pageMatchesScope(access, page, req.session.userId)
      && !blogContentAccess.canManageLegalGlobal(access)) {
      return res.status(403).json({ error: 'Страница вне вашей зоны модерации' });
    }
    if (page.status !== blogContentAccess.PAGE_STATUSES.PENDING) {
      return res.status(409).json({ error: 'Вернуть можно только материал из очереди проверки' });
    }

    const { rows } = await db.getQuery()(
      `UPDATE admin_pages_simple
       SET status = $2, updated_at = NOW()
       WHERE id = $1 AND status = $3
       RETURNING *`,
      [page.id, blogContentAccess.PAGE_STATUSES.REJECTED, blogContentAccess.PAGE_STATUSES.PENDING]
    );
    if (!rows[0]) {
      return res.status(409).json({ error: 'Статус уже изменился — обновите очередь' });
    }
    res.json(rows[0]);
  } catch (error) {
    console.error('[pages] return:', error);
    res.status(500).json({ error: error.message || 'Ошибка модерации' });
  }
});

// Ручная переиндексация документа в pgvector (только для админа)
router.post('/:id/reindex', async (req, res) => {
  const writeCtx = await assertPageWriteAccess(req, res, { pageId: req.params.id });
  if (!writeCtx) return;

  const tableName = `admin_pages_simple`;
  const existsRes = await db.getQuery()( `SELECT to_regclass($1) as exists`, [tableName] );
  if (!existsRes.rows[0].exists) return res.status(404).json({ error: 'Page table not found' });

  const { rows } = await db.getQuery()( `SELECT * FROM ${tableName} WHERE id = $1`, [req.params.id] );
  if (!rows.length) return res.status(404).json({ error: 'Page not found' });
  const page = rows[0];

  if (page.format !== 'html') {
    return res.status(422).json({ error: 'Индексация поддерживается только для HTML' });
  }

  const text = stripHtml(page.content || '');
  if (!text) {
    return res.status(422).json({ error: 'Пустое содержимое для индексации' });
  }

  try {
    const url = page.visibility === 'public' && page.status === 'published'
      ? `/public/page/${page.id}`
      : `/content/page/${page.id}`;
    
    // Удаляем старые чанки документа перед реиндексацией
    // Удаляем возможные чанки (doc_id_chunk_0, doc_id_chunk_1, ...) и сам документ (doc_id)
    const oldRowIds = [String(page.id)]; // Удаляем основной документ
    // Также удаляем возможные чанки (до 100 чанков на документ)
    for (let i = 0; i < 100; i++) {
      oldRowIds.push(`${page.id}_chunk_${i}`);
    }
    
    try {
      await ragPgvectorService.removeDocument(page.id);
      console.log(`[pages] Удалены старые чанки документа ${page.id} из rag_chunks`);
    } catch (removeError) {
      console.warn(`[pages] Ошибка удаления старых чанков (продолжаем индексацию):`, removeError.message);
    }
    
    // Используем Semantic Chunking для разбивки документа
    const semanticChunkingService = require('../services/semanticChunkingService');
    const docLength = text.length;
    let maxChunkSize = 1500;
    let overlap = 200;
    let llmThreshold = 8000;
    try {
      const aiConfigService = require('../services/aiConfigService');
      const chunking = await aiConfigService.getChunkingSettings();
      if (chunking) {
        if (Number(chunking.maxChunkSize) > 0) maxChunkSize = Number(chunking.maxChunkSize);
        if (Number(chunking.overlap) >= 0) overlap = Number(chunking.overlap);
        if (Number(chunking.llmThreshold) > 0) llmThreshold = Number(chunking.llmThreshold);
      }
    } catch (_) { /* defaults */ }
    const useLLM = docLength <= llmThreshold;

    const chunks = await semanticChunkingService.chunkDocument(text, {
      maxChunkSize,
      overlap,
      useLLM
    });

    const corpusAudience = (() => {
      let seo = page.seo;
      if (typeof seo === 'string') {
        try { seo = JSON.parse(seo); } catch { seo = {}; }
      }
      return Array.isArray(seo?.corpus_audience)
        ? seo.corpus_audience.map((a) => String(a).toLowerCase())
        : [];
    })();

    const pgChunks = (chunks.length ? chunks : [{ text, metadata: {} }]).map((chunk, index) => ({
      row_id: chunks.length > 1 ? `${page.id}_chunk_${index}` : String(page.id),
      text: chunk.text || text,
      audience_tags: corpusAudience,
      metadata: {
        doc_id: page.id,
        chunk_index: index,
        section: chunk.metadata?.section || 'Документ',
        parent_doc_id: page.id,
        title: page.title,
        url: chunks.length > 1 ? `${url}#chunk_${index}` : url,
        visibility: page.visibility,
        required_permission: page.required_permission,
        format: page.format,
        updated_at: page.updated_at || null,
        corpus_audience: corpusAudience
      }
    }));
    await ragPgvectorService.upsertDocumentChunks({ pageId: page.id, chunks: pgChunks });

    res.json({ success: true, chunksCount: chunks.length });
  } catch (e) {
    console.error('[pages] manual reindex error:', e.message);
    res.status(500).json({ error: 'Ошибка индексации' });
  }
});

// Редактировать страницу по id
router.patch('/:id', legalFileUpload, async (req, res) => {
  console.log('[pages] PATCH /:id: Начало обработки запроса на обновление страницы ID:', req.params.id);
  try {
    const writeCtx = await assertPageWriteAccess(req, res, { pageId: req.params.id });
    if (!writeCtx) return;
    const { access, pageRow } = writeCtx;
    const blogContentAccess = require('../services/blogContentAccessService');
  
  const tableName = `admin_pages_simple`;
  const existsRes = await db.getQuery()(
    `SELECT to_regclass($1) as exists`, [tableName]
  );
  if (!existsRes.rows[0].exists) return res.status(404).json({ error: 'Page table not found' });
  
  const incoming = req.body || {};
  const updateData = {};

  // Модерация: автор не может сам выставить / удержать published
  {
    const submitForReview = incoming.submit_for_review === true
      || incoming.submit_for_review === 'true'
      || incoming.submitForReview === true;
    if (blogContentAccess.canPublishDirectly(access)) {
      if ('status' in incoming) {
        updateData.status = blogContentAccess.normalizePageStatus(incoming.status, { allowPublished: true });
      }
    } else if ('status' in incoming || submitForReview) {
      updateData.status = blogContentAccess.resolveAuthorWriteStatus(incoming.status, { submitForReview });
    } else if (pageRow?.status === blogContentAccess.PAGE_STATUSES.PUBLISHED) {
      // Любая правка автором снимает с паблика → снова в очередь
      updateData.status = blogContentAccess.PAGE_STATUSES.PENDING;
    }
  }
  
  console.log(`[pages] PATCH /:id (${req.params.id}): получены данные для обновления:`, JSON.stringify(incoming, null, 2));
  console.log(`[pages] PATCH /:id (${req.params.id}): тип req.body:`, typeof req.body);
  console.log(`[pages] PATCH /:id (${req.params.id}): ключи в req.body:`, Object.keys(incoming));
  
  // Обрабатываем required_permission: 
  // Если visibility меняется на public, required_permission должен быть null
  // Если visibility = internal и нет required_permission, устанавливаем null
  if ('visibility' in incoming && incoming.visibility === 'public') {
    updateData.required_permission = null;
  } else if ('required_permission' in incoming) {
    if (incoming.required_permission) {
      const perm = String(incoming.required_permission).trim();
      updateData.required_permission = (perm && perm !== 'null' && perm !== '') ? perm : null;
    } else {
      updateData.required_permission = null;
    }
  }
  
  for (const [k, v] of Object.entries(incoming)) {
    if (FIELDS_TO_EXCLUDE.includes(k)) continue;
    if (k === 'required_permission') continue; // Уже обработано выше
    if (k === 'status') continue; // модерация выше
    if (k === 'submit_for_review' || k === 'submitForReview') continue;
    if (k === 'feed_filter_ids' || k === 'seoHtml' || k === 'catalog_terms' || k === 'catalog_term_ids'
      || k === 'catalog_category' || k === 'catalog_condition' || k === 'catalog_country'
      || k === 'catalog_region' || k === 'catalog_city'
      || k === 'catalog_section_id' || k === 'catalog_attrs' || k === 'catalog_section') continue;
    // Обрабатываем show_in_blog как boolean
    if (k === 'show_in_blog') {
      updateData[k] = v === true || v === 'true' || v === 1 || v === '1';
      continue;
    }
    
  // Обрабатываем slug
    if (k === 'slug') {
      const currentPageId = parseInt(req.params.id, 10);
      if (v && String(v).trim()) {
        // Если slug передан, проверяем уникальность
        const uniqueSlug = await generateUniqueSlug(v, currentPageId, tableName);
        updateData[k] = uniqueSlug;
      } else if (incoming.title) {
        // Если slug не передан, но есть title, генерируем из title
        const uniqueSlug = await generateUniqueSlug(incoming.title, currentPageId, tableName);
        updateData[k] = uniqueSlug;
      }
      continue;
    }
    
    // Нормализуем категорию: приводим к нижнему регистру для консистентности
    if (k === 'category') {
      updateData[k] = (v && String(v).trim()) ? String(v).trim().toLowerCase() : null;
    }
    // Обрабатываем category_id: может быть null или числом
    else if (k === 'category_id') {
      if (v === null || v === 'null' || v === '' || v === undefined) {
        updateData[k] = null;
      } else {
        const parsed = parseInt(v);
        updateData[k] = isNaN(parsed) ? null : parsed;
      }
    }
    // Обрабатываем parent_id: может быть null или числом
    else if (k === 'parent_id') {
      if (v === null || v === 'null' || v === '' || v === undefined) {
        updateData[k] = null;
      } else {
        const parsed = parseInt(v);
        updateData[k] = isNaN(parsed) ? null : parsed;
      }
    }
    // Обрабатываем order_index: должно быть числом
    else if (k === 'order_index') {
      if (v === null || v === 'null' || v === '' || v === undefined) {
        updateData[k] = 0;
      } else {
        const parsed = parseInt(v);
        updateData[k] = isNaN(parsed) ? 0 : parsed;
      }
    }
    // Обрабатываем is_index_page: должно быть boolean
    else if (k === 'is_index_page') {
      updateData[k] = v === true || v === 'true' || v === 1 || v === '1';
    }
    // Обрабатываем JSON поля (seo, settings) - могут прийти как строка из FormData
    else if (k === 'seo' || k === 'settings') {
      if (typeof v === 'string') {
        try {
          // Если это строка JSON, пытаемся распарсить
          const parsed = JSON.parse(v);
          updateData[k] = parsed;
        } catch (e) {
          // Если не JSON, сохраняем как строку или null
          updateData[k] = v && v.trim() ? v : null;
        }
      } else if (typeof v === 'object' && v !== null) {
        // Если это уже объект, сериализуем в JSON
        updateData[k] = v;
      } else {
        updateData[k] = v || null;
      }
    }
    // Остальные поля
    else {
      updateData[k] = typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
    }
  }
  
  console.log(`[pages] PATCH /:id (${req.params.id}): обработанные данные для обновления:`, updateData);
  if (req.file) {
    updateData.format = req.file.mimetype?.startsWith('image/') ? 'image' : 'pdf';
    updateData.mime_type = req.file.mimetype || null;
    updateData.storage_type = 'file';
    updateData.file_path = path.join('/uploads', 'legal', path.basename(req.file.path));
    updateData.size_bytes = req.file.size;
  }
  const entries = Object.entries(updateData);
  if (!entries.length) return res.status(400).json({ error: 'No fields to update' });

  let previousSlug = null;
  if (Object.prototype.hasOwnProperty.call(updateData, 'slug')) {
    try {
      const { rows: prevRows } = await db.getQuery()(
        `SELECT slug FROM ${tableName} WHERE id = $1 LIMIT 1`,
        [req.params.id]
      );
      previousSlug = prevRows[0]?.slug || null;
    } catch (e) {
      console.warn('[pages] PATCH: не удалось прочитать предыдущий slug:', e.message);
    }
  }

  const setClause = entries.map(([f], i) => `"${f}" = $${i + 1}`).join(', ');
  const values = entries.map(([, v]) => v);
  values.push(req.params.id);

  const sql = `UPDATE ${tableName} SET ${setClause}, updated_at = NOW() WHERE id = $${entries.length + 1} RETURNING *`;
  console.log(`[pages] PATCH /:id (${req.params.id}): SQL запрос:`, sql);
  console.log(`[pages] PATCH /:id (${req.params.id}): значения:`, values);
  
  // Проверяем, что ответ еще не был отправлен перед запросом к БД
  if (res.headersSent || res.destroyed) {
    console.error('[pages] PATCH /:id: Ответ уже отправлен перед запросом к БД');
    return;
  }
  
  console.log('[pages] PATCH /:id: Выполнение SQL запроса к БД...');
  let rows;
  try {
    const result = await db.getQuery()(sql, values);
    rows = result.rows;
  } catch (dbError) {
    console.error('[pages] PATCH /:id: Ошибка БД при выполнении SQL:', dbError);
    console.error('[pages] PATCH /:id: Код ошибки БД:', dbError.code);
    console.error('[pages] PATCH /:id: Сообщение БД:', dbError.message);
    console.error('[pages] PATCH /:id: Детали БД:', dbError.detail);
    
    // Если ответ уже отправлен, не пытаемся отправлять ошибку
    if (res.headersSent || res.destroyed) {
      console.error('[pages] PATCH /:id: Ответ уже отправлен в catch блоке БД');
      return;
    }
    
    // Определяем статус код на основе типа ошибки
    let statusCode = 500;
    let errorMessage = 'Ошибка при обновлении страницы';
    
    if (dbError.message && dbError.message.includes('timeout exceeded when trying to connect')) {
      statusCode = 503; // Service Unavailable
      errorMessage = 'Ошибка подключения к базе данных. Попробуйте позже.';
    } else if (dbError.code === '23505') { // PostgreSQL unique violation
      statusCode = 409; // Conflict
      errorMessage = 'Страница с такими данными уже существует';
    } else if (dbError.code === '23502') { // PostgreSQL not null violation
      statusCode = 400; // Bad Request
      errorMessage = 'Отсутствует обязательное поле: ' + (dbError.column || 'неизвестно');
    } else if (dbError.code === '42703') { // PostgreSQL undefined column
      statusCode = 400; // Bad Request
      errorMessage = 'Неверное поле в запросе: ' + (dbError.message || 'неизвестно');
    } else if (dbError.message) {
      errorMessage = dbError.message;
    }
    
    return res.status(statusCode).json({
      success: false,
      error: errorMessage,
      message: errorMessage
    });
  }
  
  if (!rows.length) {
    console.error('[pages] PATCH /:id: Страница не найдена после обновления');
    return res.status(404).json({ error: 'Page not found' });
  }
  
  const updated = rows[0];
  
  console.log(`[pages] PATCH /:id (${req.params.id}): страница успешно обновлена:`, {
    id: updated.id,
    title: updated.title,
    category: updated.category,
    parent_id: updated.parent_id,
    order_index: updated.order_index,
    is_index_page: updated.is_index_page,
    visibility: updated.visibility,
    required_permission: updated.required_permission
  });

  if (
    previousSlug &&
    updated.slug &&
    String(previousSlug).trim() !== String(updated.slug).trim()
  ) {
    try {
      await saveSlugAlias(updated.id, previousSlug);
      await removePreRenderHtmlForSlug(previousSlug);
      // Удаляем alias нового slug у этой же страницы, если он был
      await db.getQuery()(
        `DELETE FROM admin_page_slug_aliases WHERE page_id = $1 AND slug = $2`,
        [updated.id, updated.slug]
      );
    } catch (aliasErr) {
      console.warn('[pages] PATCH: ошибка сохранения slug alias:', aliasErr.message);
    }
  }

  // Проверяем еще раз перед отправкой ответа
  if (res.headersSent || res.destroyed) {
    console.error('[pages] PATCH /:id: Ответ уже отправлен после запроса к БД');
    return;
  }

  // Индексация выполняется ТОЛЬКО вручную через кнопку "Индекс" (POST /:id/reindex)
  // Автоматическая индексация при обновлении отключена

  // Pre-render SEO HTML синхронно до ответа Publish (или cleanup)
  const seo = await ensureSeoForPage(updated);

  let feed_filter_ids;
  let feed_filter_error;
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'feed_filter_ids')) {
    try {
      const blogFeedService = require('../services/blogFeedService');
      let rawIds = req.body.feed_filter_ids;
      if (typeof rawIds === 'string') {
        try {
          rawIds = JSON.parse(rawIds);
        } catch {
          rawIds = rawIds.split(',').map((s) => s.trim()).filter(Boolean);
        }
      }
      feed_filter_ids = await blogFeedService.setPageFilterIds(updated.id, rawIds);
    } catch (filterErr) {
      console.warn('[pages] PATCH: sync feed filters:', filterErr.message);
      feed_filter_ids = [];
      feed_filter_error = filterErr.message;
    }
  } else {
    try {
      const blogFeedService = require('../services/blogFeedService');
      feed_filter_ids = await blogFeedService.getPageFilterIds(updated.id);
    } catch {
      feed_filter_ids = [];
    }
  }

  let catalogMeta = { catalog_section_id: null, catalog_attrs: [] };
  let catalog_terms_error;
  const body = req.body || {};
  if (
    Object.prototype.hasOwnProperty.call(body, 'catalog_section_id')
    || Object.prototype.hasOwnProperty.call(body, 'catalog_attrs')
    || Object.prototype.hasOwnProperty.call(body, 'catalog_terms')
    || Object.prototype.hasOwnProperty.call(body, 'catalog_term_ids')
  ) {
    try {
      const catalogFilters = require('../services/catalogFiltersService');
      let attrs = body.catalog_attrs;
      if (typeof attrs === 'string') {
        try { attrs = JSON.parse(attrs); } catch { attrs = []; }
      }
      catalogMeta = await catalogFilters.applyEntityCatalogPayload('page', updated.id, {
        catalog_section_id: body.catalog_section_id || null,
        catalog_attrs: attrs || [],
      });
    } catch (termErr) {
      console.warn('[pages] PATCH: sync catalog attrs:', termErr.message);
      catalogMeta = { catalog_section_id: null, catalog_attrs: [] };
      catalog_terms_error = termErr.message;
    }
  } else {
    try {
      const catalogFilters = require('../services/catalogFiltersService');
      catalogMeta = await catalogFilters.getPageCatalog(updated.id);
    } catch {
      catalogMeta = { catalog_section_id: null, catalog_attrs: [] };
    }
  }

  const updateResponse = {
    ...updated,
    seoHtml: seo,
    feed_filter_ids,
    catalog_section_id: catalogMeta.catalog_section_id,
    catalog_section: catalogMeta.catalog_section || null,
    catalog_attrs: catalogMeta.catalog_attrs || [],
  };
  if (feed_filter_error) {
    updateResponse.feed_filter_error = feed_filter_error;
  }
  if (catalog_terms_error) {
    updateResponse.catalog_terms_error = catalog_terms_error;
  }
  {
    const wasPublishedBlog = pageRow?.status === 'published'
      && (pageRow?.show_in_blog === true || pageRow?.show_in_blog === 'true' || pageRow?.show_in_blog === 1);
    const nowPublishedBlog = updated.status === 'published'
      && (updated.show_in_blog === true || updated.show_in_blog === 'true' || updated.show_in_blog === 1);
    if (nowPublishedBlog && !wasPublishedBlog) {
      try {
        const blogSubscriptionService = require('../services/blogSubscriptionService');
        blogSubscriptionService.enqueueNotifyForPage(updated.id).catch((e) => {
          console.warn('[pages] PATCH subscription notify:', e.message);
        });
      } catch (notifyErr) {
        console.warn('[pages] PATCH subscription notify:', notifyErr.message);
      }
    }
  }
  res.json(updateResponse);
  } catch (error) {
    console.error('[pages] PATCH /:id: Ошибка при обновлении страницы:', error);
    console.error('[pages] PATCH /:id: Стек ошибки:', error.stack);
    console.error('[pages] PATCH /:id: Код ошибки:', error.code);
    console.error('[pages] PATCH /:id: Сообщение ошибки:', error.message);
    
    // Если ответ уже отправлен, не пытаемся отправлять ошибку
    if (res.headersSent || res.destroyed) {
      console.error('[pages] PATCH /:id: Ответ уже отправлен в catch блоке');
      return;
    }
    
    // Определяем статус код на основе типа ошибки
    let statusCode = 500;
    let errorMessage = 'Ошибка при обновлении страницы';
    
    if (error.message && error.message.includes('timeout exceeded when trying to connect')) {
      statusCode = 503; // Service Unavailable
      errorMessage = 'Ошибка подключения к базе данных. Попробуйте позже.';
    } else if (error.code === '23505') { // PostgreSQL unique violation
      statusCode = 409; // Conflict
      errorMessage = 'Страница с такими данными уже существует';
    } else if (error.message) {
      errorMessage = error.message;
    }
    
    res.status(statusCode).json({
      success: false,
      error: errorMessage,
      message: errorMessage
    });
  }
});

// Удалить страницу по id
router.delete('/:id', async (req, res) => {
  const writeCtx = await assertPageWriteAccess(req, res, { pageId: req.params.id });
  if (!writeCtx) return;
  
  const tableName = `admin_pages_simple`;
  const pageId = parseInt(req.params.id);
  
  const existsRes = await db.getQuery()(
    `SELECT to_regclass($1) as exists`, [tableName]
  );
  if (!existsRes.rows[0].exists) return res.status(404).json({ error: 'Page table not found' });
  
  // Сначала получаем информацию о странице перед удалением
  const pageResult = await db.getQuery()(
    `SELECT * FROM ${tableName} WHERE id = $1`, 
    [pageId]
  );
  if (!pageResult.rows.length) return res.status(404).json({ error: 'Page not found' });
  const pageToDelete = pageResult.rows[0];
  
  // Находим все медиа-файлы, связанные с этой страницей
  try {
    const mediaResult = await db.getQuery()(
      `SELECT id FROM content_media WHERE page_id = $1`,
      [pageId]
    );
    
    const deletedMediaCount = mediaResult.rows.length;
    console.log(`[pages] Найдено ${deletedMediaCount} медиа-файлов, связанных со страницей ${pageId}`);
    
    const contentMediaStore = require('../services/contentMediaStore');
    for (const media of mediaResult.rows) {
      await contentMediaStore.deleteMediaById(media.id);
    }
    
    if (deletedMediaCount > 0) {
      console.log(`[pages] Обработано ${deletedMediaCount} медиа-файлов при удалении страницы ${pageId}`);
    }
  } catch (mediaError) {
    console.error('[pages] Ошибка при удалении медиа-файлов:', mediaError);
    // Продолжаем удаление страницы даже если произошла ошибка с медиа-файлами
  }
  
  // Удаляем страницу
  const { rows } = await db.getQuery()(
    `DELETE FROM ${tableName} WHERE id = $1 RETURNING *`, 
    [pageId]
  );
  if (!rows.length) return res.status(404).json({ error: 'Page not found' });
  const deleted = rows[0];

  if (deleted?.slug) {
    try {
      removeHtmlForSlug(String(deleted.slug).trim());
    } catch (e) {
      console.warn('[pages] DELETE: не удалось удалить SEO HTML:', e.message);
    }
  }
  
  // Удаляем из векторного поиска
  try {
    if (deleted && deleted.format === 'html') {
      // Удаляем документ и все его чанки
      const rowIdsToDelete = [String(deleted.id)]; // Основной документ
      // Удаляем возможные чанки (до 100 чанков на документ)
      for (let i = 0; i < 100; i++) {
        rowIdsToDelete.push(`${deleted.id}_chunk_${i}`);
      }
      await ragPgvectorService.removeDocument(deleted.id);
      console.log(`[pages] Удалены документ ${deleted.id} и чанки из rag_chunks`);
    }
  } catch (e) {
    console.error('[pages] vector remove error:', e.message);
  }
  
  res.json(deleted);
});

// Публичные маршруты для просмотра страниц (доступны всем пользователям)
// Получить все опубликованные страницы
router.get('/public/all', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    
    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.json([]);
    }
    
    // Поддержка фильтрации по категории и родителю
    const { category, parent_id, search } = req.query;
    let whereClause = `WHERE visibility = 'public' AND status = 'published'`;
    const params = [];
    let paramIndex = 1;
    
    if (category) {
      whereClause += ` AND category = $${paramIndex}`;
      params.push(category);
      paramIndex++;
    }
    
    if (parent_id !== undefined) {
      if (parent_id === null || parent_id === 'null' || parent_id === '') {
        whereClause += ` AND parent_id IS NULL`;
      } else {
        const parsed = parseInt(parent_id);
        if (!isNaN(parsed)) {
          whereClause += ` AND parent_id = $${paramIndex}`;
          params.push(parsed);
          paramIndex++;
        }
      }
    }
    
    if (search) {
      whereClause += ` AND (title ILIKE $${paramIndex} OR summary ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }
    
    // Сортировка: сначала по категории, затем по order_index, затем по created_at
    const { rows } = await db.getQuery()(`
      SELECT * FROM ${tableName} 
      ${whereClause}
      ORDER BY 
        COALESCE(category, '') ASC,
        COALESCE(order_index, 0) ASC,
        created_at DESC
    `, params);
    
    console.log(`[pages] GET /public/all: найдено ${rows.length} публичных документов`);
    if (rows.length > 0) {
      console.log(`[pages] Примеры документов:`, rows.slice(0, 3).map(r => ({ id: r.id, title: r.title, category: r.category })));
    }

    await ensureMissingSlugs(rows, tableName);
    res.json(rows);
  } catch (error) {
    console.error('Ошибка получения публичных страниц:', error);
    // Возвращаем пустой массив вместо объекта с ошибкой, чтобы фронтенд не ломался
    console.error('[pages] GET /public/all: ошибка, возвращаем пустой массив');
    res.status(500).json([]);
  }
});

// Получить все страницы блога (только с show_in_blog = true)
router.get('/blog/all', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;

    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );

    if (!existsRes.rows[0].exists) {
      return res.json([]);
    }

    await ensurePageOwnerColumns();
    // Поддержка фильтрации по CMS-категории документа, поиску, sort-фильтру ленты и связанным фасетам каталога.
    // for_seo=1 — полный список для prerender/sitemap, без подборки default-фильтра.
    const {
      category: cmsCategory,
      search,
      filter: filterSlug,
      for_seo: forSeoRaw,
      owner: ownerRaw,
    } = req.query;
    const catalogSection = req.query.section || req.query.group || null;
    const reservedFacetKeys = new Set([
      'category', 'search', 'filter', 'for_seo', 'section', 'group',
      'page', 'q', 'sort', 'only_used', 'scope', 'catalog_category',
      'condition', 'country', 'region', 'city', 'owner',
    ]);
    const catalogAttrFacets = {};
    for (const [k, v] of Object.entries(req.query || {})) {
      if (reservedFacetKeys.has(k)) continue;
      if (typeof v === 'string' && v.trim()) catalogAttrFacets[k] = v.trim();
    }
    const forSeo = forSeoRaw === '1' || forSeoRaw === 'true';
    let whereClause = `WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE`;
    const params = [];
    let paramIndex = 1;

    const ownerUserId = Number(ownerRaw);
    if (Number.isInteger(ownerUserId) && ownerUserId > 0) {
      whereClause += ` AND owner_user_id = $${paramIndex}`;
      params.push(ownerUserId);
      paramIndex++;
    }

    const hasCatalogFacets = Boolean(
      catalogSection || Object.keys(catalogAttrFacets).length
    );
    if (cmsCategory && !hasCatalogFacets) {
      whereClause += ` AND category = $${paramIndex}`;
      params.push(cmsCategory);
      paramIndex++;
    }
    
    if (search) {
      whereClause += ` AND (title ILIKE $${paramIndex} OR summary ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }
    
    // Базовый порядок; финальная сортировка — после engagement + pins
    const { rows } = await db.getQuery()(`
      SELECT * FROM ${tableName} 
      ${whereClause}
      ORDER BY 
        created_at DESC,
        COALESCE(order_index, 0) ASC
    `, params);
    
    console.log(`[pages] GET /blog/all: найдено ${rows.length} страниц блога`);
    
    // Обрабатываем результаты: генерируем slug + расшифровываем title/summary для SEO и UI
    const processedRows = await Promise.all(rows.map(async (row) => {
      try {
        const decrypted = await decryptPageRow(row);
        row.title = decrypted.title || row.title;
        row.summary = decrypted.summary || row.summary;
        // content только для извлечения cover_url; в API-ответ не попадает (sanitizeBlogListItem)
        row.content = decrypted.content || row.content;
        row.seo = decrypted.seo || row.seo;
      } catch (decryptErr) {
        console.warn(`[pages] GET /blog/all: decrypt failed for ${row.id}:`, decryptErr.message);
      }

      // Если у страницы нет slug, генерируем его из title
      if (!row.slug || row.slug.trim() === '') {
        try {
          const title = row.title || `page-${row.id}`;
          const newSlug = await generateUniqueSlug(title, row.id, tableName);
          
          await db.getQuery()(
            `UPDATE ${tableName} SET slug = $1 WHERE id = $2`,
            [newSlug, row.id]
          );
          
          row.slug = newSlug;
          
          console.log(`[pages] GET /blog/all: сгенерирован slug "${newSlug}" для страницы ${row.id}`);
        } catch (error) {
          console.error(`[pages] GET /blog/all: ошибка генерации slug для страницы ${row.id}:`, error);
          row.slug = `page-${row.id}`;
        }
      }
      
      const withCover = attachCoverToPage(row);
      return sanitizeBlogListItem(withCover);
    }));

    const withCounts = await attachEngagementCounts(processedRows);
    const withPreviews = await attachPreviewComments(withCounts);

    let withCatalogTags = withPreviews;
    try {
      const catalogFilters = require('../services/catalogFiltersService');
      const tagsMap = await catalogFilters.getPagesCatalogTagsMap(withPreviews.map((p) => p.id));
      withCatalogTags = withPreviews.map((p) => ({
        ...p,
        catalog_tags: tagsMap.get(Number(p.id)) || [],
      }));
    } catch (tagsErr) {
      console.warn('[pages] GET /blog/all: catalog tags fallback:', tagsErr.message);
    }

    let facetFiltered = withCatalogTags;
    try {
      const catalogFilters = require('../services/catalogFiltersService');
      const catalogFacets = { section: catalogSection, ...catalogAttrFacets };
      if (Object.values(catalogFacets).some(Boolean)) {
        const allowed = await catalogFilters.filterPageIdsByFacets(catalogFacets);
        if (allowed) {
          facetFiltered = withCatalogTags.filter((p) => allowed.has(p.id));
        }
      }
    } catch (facetErr) {
      console.warn('[pages] GET /blog/all: catalog facet fallback:', facetErr.message);
    }

    let sorted = facetFiltered;
    try {
      const blogFeedService = require('../services/blogFeedService');
      const pinnedMap = await blogFeedService.getPinnedMap();
      if (forSeo) {
        sorted = blogFeedService.sortFeedPages(facetFiltered, {
          sortBy: 'new',
          pinnedMap,
        }).map((page) => ({
          ...page,
          is_pinned: pinnedMap.has(page.id),
          pin_position: pinnedMap.has(page.id) ? pinnedMap.get(page.id) : null,
        }));
      } else {
        const activeFilter = await blogFeedService.getFilterBySlug(
          typeof filterSlug === 'string' ? filterSlug : null
        );
        const curatedIds = activeFilter?.id
          ? await blogFeedService.getFilterPageIds(activeFilter.id)
          : null;
        // Важно: ограничение curated-фильтра идёт поверх уже отфильтрованных фасетов каталога
        const restricted = blogFeedService.applyFilterPageRestriction(facetFiltered, curatedIds);
        sorted = blogFeedService.sortFeedPages(restricted, {
          sortBy: activeFilter?.sort_by || 'new',
          pinnedMap,
        }).map((page) => ({
          ...page,
          is_pinned: pinnedMap.has(page.id),
          pin_position: pinnedMap.has(page.id) ? pinnedMap.get(page.id) : null,
        }));
      }
    } catch (sortErr) {
      console.warn('[pages] GET /blog/all: feed sort fallback:', sortErr.message);
      sorted = facetFiltered;
    }

    const isGuest = !req.session?.authenticated;
    if (isGuest && !forSeo) {
      try {
        const blogFeedService = require('../services/blogFeedService');
        const guestLimit = await blogFeedService.getGuestLimit();
        if (guestLimit != null && guestLimit >= 0) {
          sorted = sorted.slice(0, guestLimit);
        }
      } catch (limitErr) {
        console.warn('[pages] GET /blog/all: guest_limit fallback:', limitErr.message);
      }
    }

    res.json(sorted);
  } catch (error) {
    console.error('Ошибка получения страниц блога:', error);
    res.status(500).json({
      error: error.message || 'Ошибка получения страниц блога',
    });
  }
});

// Получить страницу блога по slug
router.get('/blog/:slug', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    let slug = req.params.slug;
    
    // Декодируем slug (на случай если он был закодирован)
    try {
      slug = decodeURIComponent(slug);
    } catch (e) {
      // Если декодирование не удалось, используем как есть
      console.warn('[pages] Ошибка декодирования slug:', e.message);
    }
    
    // Валидация slug
    if (!slug || typeof slug !== 'string' || slug.trim() === '') {
      return res.status(400).json({ error: 'Невалидный slug' });
    }
    
    slug = slug.trim();
    
    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    // Получаем страницу по slug
    let { rows } = await db.getQuery()(
      `SELECT * FROM ${tableName} 
       WHERE slug = $1 
       AND visibility = 'public' 
       AND status = 'published' 
       AND show_in_blog = TRUE
       LIMIT 1`,
      [slug]
    );
    
    console.log(`[pages] GET /blog/:slug: поиск по slug "${slug}", найдено строк: ${rows.length}`);
    
    if (rows.length === 0) {
      // Пробуем найти страницу без учета регистра и пробелов
      const { rows: rowsCaseInsensitive } = await db.getQuery()(
        `SELECT * FROM ${tableName} 
         WHERE LOWER(TRIM(slug)) = LOWER(TRIM($1))
         AND visibility = 'public' 
         AND status = 'published' 
         AND show_in_blog = TRUE
         LIMIT 1`,
        [slug]
      );
      
      if (rowsCaseInsensitive.length > 0) {
        console.log(`[pages] GET /blog/:slug: найдено с учетом регистра, slug в БД: "${rowsCaseInsensitive[0].slug}"`);
        rows.push(rowsCaseInsensitive[0]);
      }
    }

    if (rows.length === 0) {
      // Alias → канонический slug (SPA сделает router.replace; bots получают stub HTML)
      try {
        const alias = await findCanonicalSlugByAlias(slug);
        if (alias?.canonical_slug && alias.canonical_slug !== slug) {
          const { rows: aliasPages } = await db.getQuery()(
            `SELECT * FROM ${tableName}
             WHERE id = $1
             AND visibility = 'public'
             AND status = 'published'
             AND show_in_blog = TRUE
             LIMIT 1`,
            [alias.page_id]
          );
          if (aliasPages.length > 0) {
            const decrypted = attachCoverToPage(await decryptPageRow(aliasPages[0]));
            const redirectPath = `/blog/${encodeURIComponent(alias.canonical_slug)}`;
            res.set('X-Canonical-Slug', alias.canonical_slug);
            res.set('X-Redirected-From', slug);
            res.set('Location', redirectPath);
            // 301 для клиентов, которые не follow'ят на HTML; тело — для SPA/axios
            return res.status(301).json({
              redirect: true,
              redirectSlug: alias.canonical_slug,
              redirectPath,
              page: decrypted
            });
          }
        }
      } catch (aliasError) {
        console.warn('[pages] GET /blog/:slug: alias lookup failed:', aliasError.message);
      }

      // Показываем все доступные slug для отладки (только в dev режиме)
      if (process.env.NODE_ENV !== 'production') {
        const { rows: allSlugs } = await db.getQuery()(
          `SELECT id, slug, title FROM ${tableName} 
           WHERE visibility = 'public' 
           AND status = 'published' 
           AND show_in_blog = TRUE
           LIMIT 10`
        );
        console.log(`[pages] GET /blog/:slug: доступные slug:`, allSlugs.map(r => ({ id: r.id, slug: r.slug })));
      }
      
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    console.log(`[pages] GET /blog/:slug: страница найдена, id: ${rows[0].id}, slug: ${rows[0].slug}`);
    
    const decryptedPage = applyListingWatermarksToPage(
      attachCoverToPage(await decryptPageRow(rows[0]))
    );
    res.json(decryptedPage);
  } catch (error) {
    console.error('Ошибка получения страницы блога по slug:', error);
    res.status(500).json({ error: 'Ошибка получения страницы' });
  }
});

// Список публичных страниц (не блог) для SEO / pre-render / UI /content/published
router.get('/published/all', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    if (!existsRes.rows[0].exists) {
      return res.json([]);
    }
    const { rows } = await db.getQuery()(`
      SELECT *
      FROM ${tableName}
      WHERE status = 'published' AND visibility = 'public'
        AND (show_in_blog IS NULL OR show_in_blog = FALSE)
      ORDER BY
        COALESCE(category, '') ASC,
        COALESCE(order_index, 0) ASC,
        created_at DESC
    `);
    await ensureMissingSlugs(rows, tableName);
    res.json(rows.filter((r) => r.slug && String(r.slug).trim()));
  } catch (error) {
    console.error('Ошибка получения списка published:', error);
    res.status(500).json([]);
  }
});

// Получить публичную страницу по slug (для /content/published)
router.get('/published/:slug', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    let slug = req.params.slug;
    
    // Декодируем slug (на случай если он был закодирован)
    try {
      slug = decodeURIComponent(slug);
    } catch (e) {
      console.warn('[pages] Ошибка декодирования slug:', e.message);
    }
    
    // Валидация slug
    if (!slug || typeof slug !== 'string' || slug.trim() === '') {
      return res.status(400).json({ error: 'Невалидный slug' });
    }
    
    slug = slug.trim();
    
    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    // Получаем страницу по slug (без условия show_in_blog)
    let { rows } = await db.getQuery()(
      `SELECT * FROM ${tableName} 
       WHERE slug = $1 
       AND visibility = 'public' 
       AND status = 'published'
       LIMIT 1`,
      [slug]
    );
    
    console.log(`[pages] GET /published/:slug: поиск по slug "${slug}", найдено строк: ${rows.length}`);
    
    if (rows.length === 0) {
      // Пробуем найти страницу без учета регистра
      const { rows: rowsCaseInsensitive } = await db.getQuery()(
        `SELECT * FROM ${tableName} 
         WHERE LOWER(TRIM(slug)) = LOWER(TRIM($1))
         AND visibility = 'public' 
         AND status = 'published'
         LIMIT 1`,
        [slug]
      );
      
      if (rowsCaseInsensitive.length > 0) {
        console.log(`[pages] GET /published/:slug: найдено с учетом регистра, slug в БД: "${rowsCaseInsensitive[0].slug}"`);
        rows.push(rowsCaseInsensitive[0]);
      }
    }

    if (rows.length === 0) {
      try {
        const alias = await findCanonicalSlugByAlias(slug);
        if (alias?.canonical_slug && alias.canonical_slug !== slug) {
          const { rows: aliasPages } = await db.getQuery()(
            `SELECT * FROM ${tableName}
             WHERE id = $1
             AND visibility = 'public'
             AND status = 'published'
             LIMIT 1`,
            [alias.page_id]
          );
          if (aliasPages.length > 0) {
            const decrypted = await decryptPageRow(aliasPages[0]);
            const redirectPath = `/content/published/${encodeURIComponent(alias.canonical_slug)}`;
            res.set('X-Canonical-Slug', alias.canonical_slug);
            res.set('X-Redirected-From', slug);
            res.set('Location', redirectPath);
            return res.status(301).json({
              redirect: true,
              redirectSlug: alias.canonical_slug,
              redirectPath,
              page: decrypted
            });
          }
        }
      } catch (aliasError) {
        console.warn('[pages] GET /published/:slug: alias lookup failed:', aliasError.message);
      }
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    console.log(`[pages] GET /published/:slug: страница найдена, id: ${rows[0].id}, slug: ${rows[0].slug}`);

    const decryptedPage = await decryptPageRow(rows[0]);

    // Blog-статьи канонически живут на /blog/:slug — не отдаём второй indexable URL
    const showInBlog = decryptedPage.show_in_blog === true
      || decryptedPage.show_in_blog === 'true'
      || decryptedPage.show_in_blog === 1
      || decryptedPage.show_in_blog === '1';
    if (showInBlog && decryptedPage.slug) {
      const redirectSlug = String(decryptedPage.slug).trim();
      const redirectPath = `/blog/${encodeURIComponent(redirectSlug)}`;
      res.set('X-Canonical-Slug', redirectSlug);
      res.set('Location', redirectPath);
      return res.status(301).json({
        redirect: true,
        redirectSlug,
        redirectPath,
        page: decryptedPage,
      });
    }

    res.json(decryptedPage);
  } catch (error) {
    console.error('Ошибка получения публичной страницы по slug:', error);
    res.status(500).json({ error: 'Ошибка получения страницы' });
  }
});

// Получить иерархическую структуру всех публичных страниц
router.get('/public/structure', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.json({ categories: [] });
    }
    
    // Документы для /content/published (без blog — каноника на /blog)
    const { rows } = await db.getQuery()(`
      SELECT 
        id,
        title,
        summary,
        category,
        parent_id,
        order_index,
        nav_path,
        is_index_page,
        created_at
      FROM ${tableName} 
      WHERE visibility = 'public' AND status = 'published'
        AND (show_in_blog IS NULL OR show_in_blog = FALSE)
      ORDER BY 
        COALESCE(category, '') ASC,
        COALESCE(order_index, 0) ASC,
        created_at ASC
    `);
    
    // Группируем по категориям и строим иерархию
    const categories = {};
    const pagesById = {};
    
    console.log(`[pages] GET /public/structure: найдено ${rows.length} страниц`);
    
    rows.forEach(page => {
      pagesById[page.id] = {
        ...page,
        children: []
      };
      
      // Нормализуем категорию: приводим к нижнему регистру для консистентности
      const cat = (page.category && String(page.category).trim()) 
        ? String(page.category).trim().toLowerCase() 
        : 'uncategorized';
      if (!categories[cat]) {
        categories[cat] = {
          name: cat,
          pages: []
        };
      }
    });
    
    // Строим иерархию
    rows.forEach(page => {
      const pageObj = pagesById[page.id];
      if (page.parent_id && pagesById[page.parent_id]) {
        // Дочерний документ - добавляем в children родителя
        pagesById[page.parent_id].children.push(pageObj);
      } else {
        // Родительский документ (без parent_id) - добавляем в категорию
        // Нормализуем категорию: приводим к нижнему регистру для консистентности
        const cat = (page.category && String(page.category).trim()) 
          ? String(page.category).trim().toLowerCase() 
          : 'uncategorized';
        // Убеждаемся, что категория существует (на случай, если она была создана только в первом цикле)
        if (!categories[cat]) {
          categories[cat] = {
            name: cat,
            pages: []
          };
        }
        categories[cat].pages.push(pageObj);
      }
    });
    
    // Сортируем children внутри каждого родительского документа
    Object.values(categories).forEach(cat => {
      cat.pages.forEach(page => {
        if (page.children && Array.isArray(page.children) && page.children.length > 0) {
          page.children.sort((a, b) => {
            if (a.order_index !== b.order_index) {
              return (a.order_index || 0) - (b.order_index || 0);
            }
            return new Date(a.created_at) - new Date(b.created_at);
          });
        }
      });
    });
    
    // Загружаем все категории из таблицы document_categories (включая пустые)
    try {
      const categoriesRes = await db.getQuery()(
        `SELECT name, display_name, description, order_index 
         FROM document_categories 
         ORDER BY order_index, created_at`
      );
      categoriesRes.rows.forEach(cat => {
        const normalizedName = cat.name.toLowerCase();
        if (!categories[normalizedName]) {
          // Добавляем пустую категорию, если её нет в списке из документов
          categories[normalizedName] = {
            name: normalizedName,
            pages: []
          };
        }
        // Обновляем отображаемое название
        if (cat.display_name) {
          categories[normalizedName].display_name = cat.display_name;
        }
      });
    } catch (err) {
      console.warn('[pages] Ошибка загрузки категорий из document_categories (таблица может не существовать):', err.message);
    }
    
    console.log(`[pages] GET /public/structure: создано ${Object.keys(categories).length} категорий:`, Object.keys(categories));
    
    // Сортируем страницы в категориях: сначала родительские (с детьми), потом остальные
    Object.values(categories).forEach(cat => {
      cat.pages.sort((a, b) => {
        // Сначала документы с детьми (родительские)
        const aHasChildren = a.children && Array.isArray(a.children) && a.children.length > 0;
        const bHasChildren = b.children && Array.isArray(b.children) && b.children.length > 0;
        
        // Если a имеет детей, а b нет - a идет первым (отрицательное значение = a перед b)
        if (aHasChildren && !bHasChildren) return -1;
        // Если b имеет детей, а a нет - b идет первым (положительное значение = b перед a)
        if (!aHasChildren && bHasChildren) return 1;
        
        // Если оба с детьми или оба без детей, сортируем по order_index и created_at
        if (a.order_index !== b.order_index) {
          return (a.order_index || 0) - (b.order_index || 0);
        }
        return new Date(a.created_at) - new Date(b.created_at);
      });
      
      // Логируем результат сортировки для отладки
      console.log(`[pages] Категория "${cat.name}": порядок документов:`, 
        cat.pages.map(p => ({
          id: p.id,
          title: p.title,
          hasChildren: p.children && Array.isArray(p.children) && p.children.length > 0,
          childrenCount: p.children ? p.children.length : 0
        }))
      );
    });
    
    const result = {
      categories: Object.values(categories),
      totalPages: rows.length
    };
    
    // Логируем результат для отладки
    console.log(`[pages] GET /public/structure: возвращаем ${result.categories.length} категорий`);
    result.categories.forEach(cat => {
      console.log(`  - ${cat.name}: ${cat.pages.length} страниц`);
    });
    
    res.json(result);
  } catch (error) {
    console.error('Ошибка получения структуры страниц:', error);
    // Возвращаем пустую структуру вместо объекта с ошибкой, чтобы фронтенд не ломался
    console.error('[pages] GET /public/structure: ошибка, возвращаем пустую структуру');
    res.status(500).json({ categories: [], totalPages: 0 });
  }
});

// Получить навигацию для конкретного документа
router.get('/public/:id/navigation', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    const pageId = parseInt(req.params.id);
    
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    // Получаем текущую страницу
    const { rows: currentPage } = await db.getQuery()(`
      SELECT * FROM ${tableName} 
      WHERE id = $1 AND visibility = 'public' AND status = 'published'
    `, [pageId]);
    
    if (currentPage.length === 0) {
      return res.status(404).json({ error: 'Страница не найдена' });
    }
    
    const page = currentPage[0];
    const category = page.category || null;
    const parentId = page.parent_id || null;
    
    // Получаем все страницы той же категории/родителя для навигации
    let whereClause = `WHERE visibility = 'public' AND status = 'published'`;
    const params = [];
    let paramIndex = 1;
    
    if (parentId) {
      whereClause += ` AND parent_id = $${paramIndex}`;
      params.push(parentId);
      paramIndex++;
    } else if (category) {
      whereClause += ` AND category = $${paramIndex} AND (parent_id IS NULL OR parent_id = 0)`;
      params.push(category);
      paramIndex++;
    } else {
      whereClause += ` AND (category IS NULL OR category = '') AND (parent_id IS NULL OR parent_id = 0)`;
    }
    
    const { rows: siblings } = await db.getQuery()(`
      SELECT id, title, nav_path, order_index
      FROM ${tableName} 
      ${whereClause}
      ORDER BY COALESCE(order_index, 0) ASC, created_at ASC
    `, params);
    
    // Находим текущую страницу в списке
    const currentIndex = siblings.findIndex(p => p.id === pageId);
    const prevPage = currentIndex > 0 ? siblings[currentIndex - 1] : null;
    const nextPage = currentIndex < siblings.length - 1 ? siblings[currentIndex + 1] : null;
    
    // Получаем родительскую страницу
    let parentPage = null;
    if (parentId) {
      const { rows: parent } = await db.getQuery()(`
        SELECT id, title, nav_path FROM ${tableName} 
        WHERE id = $1 AND visibility = 'public' AND status = 'published'
      `, [parentId]);
      if (parent.length > 0) {
        parentPage = parent[0];
      }
    }
    
    // Формируем breadcrumbs
    const breadcrumbs = [];
    if (category) {
      breadcrumbs.push({ name: category, path: null });
    }
    if (parentPage) {
      breadcrumbs.push({ name: parentPage.title, path: `/content/published/${parentPage.id}` });
    }
    breadcrumbs.push({ name: page.title, path: null });
    
    res.json({
      previous: prevPage ? {
        id: prevPage.id,
        title: prevPage.title,
        path: `/content/published/${prevPage.id}`
      } : null,
      next: nextPage ? {
        id: nextPage.id,
        title: nextPage.title,
        path: `/content/published/${nextPage.id}`
      } : null,
      parent: parentPage ? {
        id: parentPage.id,
        title: parentPage.title,
        path: `/content/published/${parentPage.id}`
      } : null,
      breadcrumbs
    });
  } catch (error) {
    console.error('Ошибка получения навигации:', error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Внутренние документы (доступны всем аутентифицированным пользователям с подключенным кошельком)
router.get('/internal/all', async (req, res) => {
  try {
    if (!req.session || !req.session.authenticated) {
      return res.status(401).json({ error: 'Требуется аутентификация' });
    }
    if (!req.session.address) {
      return res.status(403).json({ error: 'Требуется подключение кошелька' });
    }

    const tableName = `admin_pages_simple`;
    const existsRes = await db.getQuery()( `SELECT to_regclass($1) as exists`, [tableName] );
    if (!existsRes.rows[0].exists) {
      return res.json([]);
    }

    const authService = require('../services/auth-service');
    const userAccessLevel = await authService.getUserAccessLevel(req.session.address);
    
    // Все аутентифицированные пользователи с подключенным кошельком могут видеть внутренние страницы
    // EDITOR может видеть все (включая черновики), обычные пользователи - только опубликованные
    const role = userAccessLevel.level; // 'user' | 'readonly' | 'editor'
    let sql;
    if (role === 'editor') {
      // Редактор видит все внутренние страницы, включая черновики
      sql = `SELECT * FROM ${tableName} WHERE visibility = 'internal' ORDER BY created_at DESC`;
    } else {
      // Обычные пользователи видят только опубликованные внутренние страницы
      sql = `SELECT * FROM ${tableName} WHERE visibility = 'internal' AND status = 'published' ORDER BY created_at DESC`;
    }
    const { rows } = await db.getQuery()(sql);
    res.json(rows);
  } catch (error) {
    console.error('Ошибка получения внутренних страниц:', error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Получить одну опубликованную страницу по id
router.get('/public/:id', async (req, res, next) => {
  // Пропускаем специальные endpoints
  if (req.params.id === 'robots.txt' || req.params.id === 'sitemap.xml') {
    return next();
  }
  
  try {
    const tableName = `admin_pages_simple`;
    
    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    if (!existsRes.rows[0].exists) {
      return res.status(404).json({ error: 'Страница не найдена или не опубликована' });
    }
    
    // Ищем страницу среди всех админов
    const { rows } = await db.getQuery()(`
      SELECT * FROM ${tableName} 
      WHERE id = $1 AND status = 'published'
    `, [req.params.id]);
    
    if (rows.length > 0) {
      return res.json(rows[0]);
    }
    
    res.status(404).json({ error: 'Страница не найдена или не опубликована' });
  } catch (error) {
    console.error('Ошибка получения публичной страницы:', error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Endpoint для robots.txt
router.get('/public/robots.txt', async (req, res) => {
  try {
    // Используем X-Forwarded-Host если доступен (от nginx), иначе обычный Host
    const domain = req.get('x-forwarded-host') || req.get('host') || req.headers.host || 'localhost';
    // Убираем порт если он есть (например, localhost:8000 -> localhost)
    const cleanDomain = domain.split(':')[0];
    // Используем X-Forwarded-Proto если доступен (от nginx), иначе req.protocol
    const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
    const baseUrl = `${protocol}://${cleanDomain}`;
    
    const robotsContent = `User-agent: *
Allow: /
Allow: /blog
Allow: /blog/
Allow: /content/published
Allow: /content/published/

# Gitea: ботам только markdown-файлы
Disallow: /gitea/
Allow: /gitea/*/src/branch/*.md
Allow: /gitea/*/raw/branch/*.md
Allow: /*.md$

# Разрешаем Googlebot публичные API для рендера/проверки индексации
Allow: /api/pages/blog/all
Allow: /api/pages/blog/
Allow: /api/pages/published/
Allow: /api/settings/footer-dle
Allow: /api/settings/region-urls
Allow: /api/settings/sidebar-notice
Allow: /api/pages/public/sitemap.xml
Allow: /api/pages/public/robots.txt

# Закрываем приватные и служебные API
Disallow: /api/auth/
Disallow: /api/admin/
Disallow: /api/ws
Disallow: /api/
Disallow: /ws
Disallow: /admin/
Disallow: /content/create
Disallow: /content/edit

Sitemap: ${baseUrl}/sitemap.xml
`;
    
    res.setHeader('Content-Type', 'text/plain');
    res.send(robotsContent);
  } catch (error) {
    console.error('Ошибка генерации robots.txt:', error);
    res.status(500).send('Error generating robots.txt');
  }
});

// Endpoint для sitemap.xml
router.get('/public/sitemap.xml', async (req, res) => {
  try {
    const tableName = `admin_pages_simple`;
    // Используем X-Forwarded-Host если доступен (от nginx), иначе обычный Host
    const domain = req.get('x-forwarded-host') || req.get('host') || req.headers.host || 'localhost';
    // Убираем порт если он есть (например, localhost:8000 -> localhost)
    const cleanDomain = domain.split(':')[0];
    // Используем X-Forwarded-Proto если доступен (от nginx), иначе req.protocol
    const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
    const baseUrl = `${protocol}://${cleanDomain}`;
    
    // Проверяем, есть ли таблица
    const existsRes = await db.getQuery()(
      `SELECT to_regclass($1) as exists`, [tableName]
    );
    
    // Генерируем XML sitemap (каждый <url> в одну строку — удобно для grep и без переносов внутри <loc>)
    let sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
    // Без trailing slash у списков — как rel=canonical в prerender/Vue (иначе GSC: canonical mismatch)
    sitemap += `  <url><loc>${escapeXml(baseUrl + '/')}</loc><changefreq>daily</changefreq><priority>1.0</priority></url>\n`;
    sitemap += `  <url><loc>${escapeXml(baseUrl + '/blog')}</loc><changefreq>daily</changefreq><priority>0.9</priority></url>\n`;
    sitemap += `  <url><loc>${escapeXml(baseUrl + '/content/published')}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>\n`;
    sitemap += `  <url><loc>${escapeXml(baseUrl + '/store')}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>\n`;

    try {
      const { rows: storeSections } = await db.getQuery()(`
        SELECT slug, updated_at FROM store_sections WHERE active = TRUE ORDER BY sort_order ASC, title ASC
      `);
      for (const s of storeSections || []) {
        if (!s.slug) continue;
        const lastmod = s.updated_at instanceof Date
          ? s.updated_at.toISOString().split('T')[0]
          : String(s.updated_at || '').split('T')[0];
        const loc = `${baseUrl}/store/s/${encodeURIComponent(s.slug)}`;
        sitemap += `  <url><loc>${escapeXml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
      }
      const { rows: storeProducts } = await db.getQuery()(`
        SELECT id, updated_at FROM store_products WHERE published = TRUE ORDER BY sort_order ASC, created_at DESC
      `);
      for (const p of storeProducts || []) {
        if (!p.id) continue;
        const lastmod = p.updated_at instanceof Date
          ? p.updated_at.toISOString().split('T')[0]
          : String(p.updated_at || '').split('T')[0];
        const loc = `${baseUrl}/store/${encodeURIComponent(p.id)}`;
        sitemap += `  <url><loc>${escapeXml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.65</priority></url>\n`;
      }
    } catch (storeSitemapErr) {
      console.warn('[sitemap] store urls skipped:', storeSitemapErr.message);
    }

    if (existsRes.rows[0].exists) {
      const { rows: blogPages } = await db.getQuery()(`
        SELECT id, slug, title, updated_at, created_at 
        FROM ${tableName} 
        WHERE status = 'published' AND visibility = 'public' AND show_in_blog = TRUE
        ORDER BY created_at DESC
      `);
      await ensureMissingSlugs(blogPages, tableName);

      for (const page of blogPages) {
        if (!page.slug || typeof page.slug !== 'string' || page.slug.trim() === '') {
          continue;
        }
        const dateObj = page.updated_at || page.created_at || new Date();
        const lastmod = dateObj instanceof Date ? dateObj.toISOString() : String(dateObj);
        const pageUrl = `${baseUrl}/blog/${encodeURIComponent(page.slug.trim())}`;
        sitemap += `  <url><loc>${escapeXml(pageUrl)}</loc><lastmod>${lastmod.split('T')[0]}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>\n`;
      }

      const { rows: otherPages } = await db.getQuery()(`
        SELECT id, slug, title, updated_at, created_at 
        FROM ${tableName} 
        WHERE status = 'published' AND visibility = 'public' AND (show_in_blog IS NULL OR show_in_blog = FALSE)
        ORDER BY created_at DESC
      `);
      await ensureMissingSlugs(otherPages, tableName);

      for (const page of otherPages) {
        if (!page.slug || typeof page.slug !== 'string' || page.slug.trim() === '') {
          continue;
        }
        const dateObj = page.updated_at || page.created_at || new Date();
        const lastmod = dateObj instanceof Date ? dateObj.toISOString() : String(dateObj);
        const pageUrl = `${baseUrl}/content/published/${encodeURIComponent(page.slug.trim())}`;
        sitemap += `  <url><loc>${escapeXml(pageUrl)}</loc><lastmod>${lastmod.split('T')[0]}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
      }
    }

    // Markdown из публичного репозитория Docs в Gitea
    const mdPaths = await fetchGiteaDocsMarkdownPaths();
    for (const mdPath of mdPaths) {
      const pageUrl = `${baseUrl}/gitea/${GITEA_SITEMAP_OWNER}/${GITEA_SITEMAP_REPO}/src/branch/${GITEA_SITEMAP_BRANCH}/${mdPath.split('/').map(encodeURIComponent).join('/')}`;
      sitemap += `  <url><loc>${escapeXml(pageUrl)}</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>\n`;
    }

    sitemap += `</urlset>`;
    
    res.setHeader('Content-Type', 'application/xml; charset=UTF-8');
    res.send(sitemap);
  } catch (error) {
    console.error('Ошибка генерации sitemap.xml:', error);
    res.status(500).send('Error generating sitemap.xml');
  }
});

// Вспомогательная функция для экранирования XML
function escapeXml(unsafe) {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

// Endpoint для ручного запуска pre-rendering блога
router.post('/blog/prerender', async (req, res) => {
  try {
    const legalCtx = await assertLegalGlobalAccess(req, res);
    if (!legalCtx) return;
    
    // Парсим параметры
    let { renderList = true, renderArticles = true, specificSlug = null } = req.body;
    
    // Валидация параметров
    renderList = Boolean(renderList);
    renderArticles = Boolean(renderArticles);
    
    // Валидация slug
    if (specificSlug && (typeof specificSlug !== 'string' || specificSlug.trim() === '')) {
      return res.status(400).json({ error: 'Невалидный slug' });
    }
    if (specificSlug) {
      specificSlug = specificSlug.trim();
    }
    
    console.log('[pages] POST /blog/prerender: Запуск pre-rendering...', {
      renderList,
      renderArticles,
      specificSlug: specificSlug || 'all'
    });
    
    preRenderBlog({
      renderBlogList: renderList,
      renderBlogArticles: renderArticles,
      renderPublishedList: renderList,
      renderPublishedArticles: renderArticles,
      specificSlug,
    }).then(() => {
      console.log('[pages] POST /blog/prerender: Pre-rendering завершен успешно');
    }).catch(err => {
      console.error('[pages] POST /blog/prerender: Ошибка pre-rendering:', err);
    });
    
    // Возвращаем ответ сразу, не дожидаясь завершения
    res.json({ 
      success: true, 
      message: 'Pre-rendering запущен. Проверьте логи для деталей.' 
    });
  } catch (error) {
    console.error('[pages] POST /blog/prerender: Ошибка:', error);
    res.status(500).json({ error: 'Ошибка запуска pre-rendering' });
  }
});

module.exports = router; 