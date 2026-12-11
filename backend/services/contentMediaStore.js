/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Склад CMS media: диск, чанки, DELETE, dual-read, короткий URL.
 * SoT: archive/TZ_CONTENT_MEDIA_CHUNKED_UPLOAD + archive/TZ_CONTENT_MEDIA_LIBRARY
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const limits = require('./contentMediaLimits');
const db = require('../db');
const { setSafeMediaHeaders } = require('../utils/safeMediaHeaders');

const META_COLUMNS = [
  'id', 'page_id', 'file_name', 'mime_type', 'file_size', 'file_hash',
  'media_type', 'alt_text', 'title', 'description', 'author_address',
  'created_at', 'updated_at', 'public_id', 'storage', 'file_path',
  'upload_id', 'status', 'expires_at', 'owner_user_id'
].join(', ');

let ownerColumnReady = false;

async function ensureOwnerUserIdColumn() {
  if (ownerColumnReady) return;
  try {
    await db.getQuery()(`
      ALTER TABLE content_media
      ADD COLUMN IF NOT EXISTS owner_user_id INTEGER
    `);
    await db.getQuery()(`
      CREATE INDEX IF NOT EXISTS content_media_owner_user_id_idx
      ON content_media (owner_user_id)
    `);
    ownerColumnReady = true;
  } catch (e) {
    console.warn('[content-media] owner_user_id column:', e.message);
  }
}

function backendRoot() {
  return path.join(__dirname, '..');
}

function uploadsContentRoot() {
  return path.join(backendRoot(), 'uploads', 'content');
}

function generatePublicId() {
  const bytes = crypto.randomBytes(limits.PUBLIC_ID_LENGTH);
  let id = '';
  for (let i = 0; i < limits.PUBLIC_ID_LENGTH; i++) {
    id += limits.PUBLIC_ID_ALPHABET[bytes[i] % limits.PUBLIC_ID_ALPHABET.length];
  }
  return id;
}

function extFromName(fileName, mimeType) {
  const fromName = path.extname(String(fileName || '')).toLowerCase();
  if (fromName && fromName.length <= 8 && /^\.[a-z0-9.]+$/i.test(fromName)) return fromName;
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('png')) return '.png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('gif')) return '.gif';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('svg')) return '.svg';
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('quicktime')) return '.mov';
  if (mime.includes('ogg')) return '.ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return '.mp3';
  if (mime.includes('wav')) return '.wav';
  if (mime.includes('aac') || mime.includes('m4a')) return '.m4a';
  return '';
}

function relMediaPath(uuid, ext) {
  const aa = uuid.slice(0, 2);
  const bb = uuid.slice(2, 4);
  return path.posix.join('uploads', 'content', 'media', aa, bb, `${uuid}${ext || ''}`);
}

function absFromRel(rel) {
  return path.resolve(backendRoot(), rel);
}

function assertSafeMediaAbs(abs) {
  const mediaRoot = path.resolve(uploadsContentRoot(), 'media');
  if (abs !== mediaRoot && !abs.startsWith(mediaRoot + path.sep)) {
    const err = new Error('unsafe media path');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  return abs;
}

function publicFileUrl(row) {
  if (row && row.public_id) return `/v/${row.public_id}`;
  if (row && row.id) return `/api/uploads/media/${row.id}/file`;
  return null;
}

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.expose = status < 500;
  err.code = code;
  err.payload = { success: false, code, message };
  return err;
}

async function uniquePublicId() {
  for (let i = 0; i < 8; i++) {
    const id = generatePublicId();
    const { rows } = await db.getQuery()(
      'SELECT 1 FROM content_media WHERE public_id = $1 LIMIT 1',
      [id]
    );
    if (!rows.length) return id;
  }
  throw httpError(500, 'PUBLIC_ID', 'Не удалось выдать public_id');
}

async function hashFile(absPath) {
  const hash = crypto.createHash('sha256');
  const rs = fs.createReadStream(absPath);
  for await (const chunk of rs) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function moveToFinal(tmpAbs, ext) {
  const uuid = crypto.randomUUID();
  const rel = relMediaPath(uuid, ext);
  const abs = absFromRel(rel);
  await ensureDir(path.dirname(abs));
  try {
    await fsp.rename(tmpAbs, abs);
  } catch (e) {
    if (e.code === 'EXDEV') {
      await fsp.copyFile(tmpAbs, abs);
      await fsp.unlink(tmpAbs).catch(() => {});
    } else {
      throw e;
    }
  }
  return { rel, abs };
}

async function unlinkQuiet(abs) {
  if (!abs) return;
  try {
    await fsp.unlink(abs);
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[content-media] unlink:', e.message);
  }
}

async function rmDirQuiet(dir) {
  try {
    await fsp.rm(dir, { recursive: true, force: true });
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[content-media] rm:', e.message);
  }
}

async function findReadyByHash(fileHash) {
  if (!fileHash) return null;
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS}
     FROM content_media
     WHERE file_hash = $1 AND (status IS NULL OR status = 'ready')
     ORDER BY id ASC
     LIMIT 1`,
    [fileHash]
  );
  return rows[0] || null;
}


/** Listing: тот же hash уже на этой карточке — один public_id, без listing_hash_alias. */
async function findReadyByHashForPage(fileHash, pageId) {
  const pid = Number(pageId);
  if (!fileHash || !Number.isInteger(pid) || pid <= 0) return null;
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS}
     FROM content_media
     WHERE file_hash = $1 AND page_id = $2 AND (status IS NULL OR status = 'ready')
     ORDER BY id ASC
     LIMIT 1`,
    [fileHash, pid]
  );
  return rows[0] || null;
}

async function findReadyByIdempotencyKey(idempotencyKey) {
  const key = String(idempotencyKey || '').trim();
  if (!key) return null;
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS.split(', ').map((column) => `cm.${column}`).join(', ')}
     FROM orchestrator_media_effects effect
     JOIN content_media cm ON cm.id = effect.media_id
     WHERE effect.idempotency_key = $1
       AND (cm.status IS NULL OR cm.status = 'ready')
     LIMIT 1`,
    [key]
  );
  return rows[0] || null;
}

async function bindMediaIdempotencyKey(idempotencyKey, mediaId) {
  const key = String(idempotencyKey || '').trim();
  if (!key) return null;
  await db.getQuery()(
    `INSERT INTO orchestrator_media_effects (idempotency_key, media_id)
     VALUES ($1, $2)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [key, mediaId]
  );
  return findReadyByIdempotencyKey(key);
}

function diskFileAlive(row) {
  if (!row || row.storage !== 'disk' || !row.file_path) return false;
  try {
    const abs = assertSafeMediaAbs(absFromRel(row.file_path));
    return fs.existsSync(abs);
  } catch {
    return false;
  }
}

function toListItem(row) {
  return {
    id: row.id,
    source: 'cms',
    page_id: row.page_id,
    file_name: row.file_name,
    mime_type: row.mime_type,
    file_size: row.file_size,
    file_hash: row.file_hash,
    media_type: row.media_type,
    alt_text: row.alt_text,
    title: row.title,
    description: row.description,
    author_address: row.author_address,
    created_at: row.created_at,
    updated_at: row.updated_at,
    public_id: row.public_id || null,
    storage: row.storage || 'bytea',
    status: row.status || 'ready',
    url: publicFileUrl(row),
    file_path: row.file_path || null,
    album_path: row.file_path || null,
  };
}

/**
 * Без COUNT(*): в content_media миллионы строк, полный подсчёт — десятки секунд.
 * Берём на одну запись больше: total = загружено до конца этой порции (+1, если есть ещё) — для «подгрузить ещё».
 */
function pageResult(rows, take, skip) {
  const hasMore = rows.length > take;
  const data = hasMore ? rows.slice(0, take) : rows;
  return {
    data,
    total: skip + data.length + (hasMore ? 1 : 0),
    has_more: hasMore,
    limit: take,
    offset: skip,
  };
}

function mimeToMediaType(mimeType, contentType) {
  const mime = String(mimeType || '').toLowerCase();
  const ct = String(contentType || '').toLowerCase();
  if (mime.startsWith('image/') || ct === 'image') return 'image';
  if (mime.startsWith('video/') || ct === 'video') return 'video';
  if (mime.startsWith('audio/') || ct === 'audio') return 'audio';
  return 'file';
}

async function listMedia({
  mediaType,
  pageId,
  q,
  limit,
  offset,
  scope = 'cms',
  source,
  ownerUserId = null,
} = {}) {
  await ensureOwnerUserIdColumn();
  const take = Math.min(Math.max(parseInt(limit, 10) || 24, 1), 100);
  const skip = Math.max(parseInt(offset, 10) || 0, 0);
  const wantAll = String(scope) === 'all';
  const sourceFilter = source && ['cms', 'chat', 'guest'].includes(String(source))
    ? String(source)
    : null;
  const ownerId = ownerUserId != null && Number.isInteger(Number(ownerUserId)) && Number(ownerUserId) > 0
    ? Number(ownerUserId)
    : null;

  // Пикер редактора / явный CMS: только content_media
  if (!wantAll || sourceFilter === 'cms') {
    const where = ['(status IS NULL OR status = \'ready\')'];
    const params = [];
    let i = 1;

    if (pageId) {
      where.push(`page_id = $${i++}`);
      params.push(parseInt(pageId, 10));
    }
    if (ownerId) {
      where.push(`owner_user_id = $${i++}`);
      params.push(ownerId);
    }
    if (mediaType && ['image', 'video', 'audio', 'file'].includes(String(mediaType))) {
      if (mediaType === 'file') {
        where.push(`media_type NOT IN ('image','video','audio')`);
      } else {
        where.push(`media_type = $${i++}`);
        params.push(mediaType);
      }
    }
    if (q && String(q).trim()) {
      const needle = String(q).trim().slice(0, 100).replace(/[%_\\]/g, '\\$&');
      where.push(`file_name ILIKE $${i++} ESCAPE '\\'`);
      params.push(`%${needle}%`);
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;
    params.push(take + 1, skip);
    const { rows } = await db.getQuery()(
      `SELECT ${META_COLUMNS}
       FROM content_media
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT $${i++} OFFSET $${i++}`,
      params
    );
    return pageResult(rows.map(toListItem), take, skip);
  }

  // Библиотека-очистка: CMS + чат + гости (без байтов в JSON)
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const params = [encryptionKey];
  let i = 2;
  const outerWhere = ['1=1'];

  if (sourceFilter) {
    outerWhere.push(`source = $${i++}`);
    params.push(sourceFilter);
  }
  if (mediaType && ['image', 'video', 'audio', 'file'].includes(String(mediaType))) {
    outerWhere.push(`media_type = $${i++}`);
    params.push(mediaType);
  }
  if (q && String(q).trim()) {
    const needle = String(q).trim().slice(0, 100).replace(/[%_\\]/g, '\\$&');
    outerWhere.push(`file_name ILIKE $${i++} ESCAPE '\\'`);
    params.push(`%${needle}%`);
  }

  /* Каждый источник отдаёт не больше offset + limit + 1 свежих строк (индекс по created_at), затем общий порядок */
  params.push(skip + take + 1);
  const cap = `$${i++}`;
  const branchEnd = `) AS b WHERE ${outerWhere.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${cap})`;
  const unionSql = `
    SELECT * FROM (
      (SELECT * FROM (
      SELECT
        id,
        'cms'::text AS source,
        file_name,
        mime_type,
        file_size::bigint AS file_size,
        media_type::text AS media_type,
        created_at,
        public_id,
        CASE
          WHEN public_id IS NOT NULL AND public_id <> '' THEN '/v/' || public_id
          ELSE '/api/uploads/media/' || id::text || '/file'
        END AS url
      FROM content_media
      WHERE (status IS NULL OR status = 'ready')
      ${branchEnd}

      UNION ALL

      (SELECT * FROM (
      SELECT
        id,
        'chat'::text AS source,
        COALESCE(NULLIF(attachment_filename, ''), 'attachment') AS file_name,
        COALESCE(attachment_mimetype, 'application/octet-stream') AS mime_type,
        COALESCE(attachment_size, 0)::bigint AS file_size,
        CASE
          WHEN COALESCE(attachment_mimetype, '') ILIKE 'image/%'
            OR COALESCE(attachment_filename, '') ~* '\\.(png|jpe?g|gif|webp|svg)$' THEN 'image'
          WHEN COALESCE(attachment_filename, '') ILIKE 'audio-%'
            OR COALESCE(attachment_mimetype, '') ILIKE 'audio/%' THEN 'audio'
          WHEN COALESCE(attachment_filename, '') ILIKE 'video-note%'
            OR COALESCE(attachment_mimetype, '') ILIKE 'video/%'
            OR COALESCE(attachment_filename, '') ~* '\\.(mp4|webm|ogg|mov|avi)$' THEN 'video'
          WHEN COALESCE(attachment_filename, '') ~* '\\.(mp3|wav|m4a|aac)$' THEN 'audio'
          ELSE 'file'
        END AS media_type,
        created_at,
        NULL::text AS public_id,
        '/api/uploads/media/chat/' || id::text || '/file' AS url
      FROM messages
      WHERE attachment_data IS NOT NULL
        AND COALESCE(attachment_size, 0) > 0
      ${branchEnd}

      UNION ALL

      (SELECT * FROM (
      SELECT
        id,
        'guest'::text AS source,
        COALESCE(NULLIF(decrypt_text(attachment_filename_encrypted, $1), ''), 'attachment') AS file_name,
        COALESCE(NULLIF(decrypt_text(attachment_mimetype_encrypted, $1), ''), 'application/octet-stream') AS mime_type,
        COALESCE(attachment_size, 0)::bigint AS file_size,
        CASE
          WHEN content_type IN ('image','video','audio') THEN content_type::text
          WHEN COALESCE(decrypt_text(attachment_mimetype_encrypted, $1), '') ILIKE 'image/%' THEN 'image'
          WHEN COALESCE(decrypt_text(attachment_filename_encrypted, $1), '') ILIKE 'audio-%'
            OR COALESCE(decrypt_text(attachment_mimetype_encrypted, $1), '') ILIKE 'audio/%' THEN 'audio'
          WHEN COALESCE(decrypt_text(attachment_filename_encrypted, $1), '') ILIKE 'video-note%'
            OR COALESCE(decrypt_text(attachment_mimetype_encrypted, $1), '') ILIKE 'video/%' THEN 'video'
          ELSE 'file'
        END AS media_type,
        created_at,
        NULL::text AS public_id,
        '/api/uploads/media/guest/' || id::text || '/file' AS url
      FROM unified_guest_messages
      WHERE attachment_data IS NOT NULL
        AND COALESCE(attachment_size, 0) > 0
      ${branchEnd}
    ) AS media_library
  `;

  params.push(take + 1, skip);
  const { rows } = await db.getQuery()(
    `${unionSql}
     ORDER BY created_at DESC, id DESC
     LIMIT $${i++} OFFSET $${i++}`,
    params
  );

  return pageResult(rows.map((row) => ({
    id: row.id,
    source: row.source,
    file_name: row.file_name,
    mime_type: row.mime_type,
    file_size: row.file_size,
    media_type: row.media_type,
    created_at: row.created_at,
    public_id: row.public_id || null,
    url: row.url,
  })), take, skip);
}

async function unlinkIfOrphanHash(fileHash, filePath, storage) {
  if (!fileHash) {
    if (storage === 'disk' && filePath) {
      try { await unlinkQuiet(assertSafeMediaAbs(absFromRel(filePath))); } catch { /* ignore */ }
    }
    return;
  }
  const { rows } = await db.getQuery()(
    'SELECT COUNT(*)::int AS count FROM content_media WHERE file_hash = $1',
    [fileHash]
  );
  if (rows[0].count > 0) return;
  if (storage === 'disk' && filePath) {
    try { await unlinkQuiet(assertSafeMediaAbs(absFromRel(filePath))); } catch { /* ignore */ }
  }
}

function escapeListingHtmlAttr(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Как ContentPageView.listingMediaToHtml — блок .listing-media для витрины. */
function listingMediaBlockHtml(photos, video) {
  const list = Array.isArray(photos) ? photos.filter(Boolean) : [];
  const parts = ['<div class="listing-media">'];
  for (const url of list) {
    parts.push(`<p><img src="${escapeListingHtmlAttr(url)}" alt=""></p>`);
  }
  if (video) {
    parts.push(
      `<p><video src="${escapeListingHtmlAttr(video)}" controls preload="metadata"></video></p>`,
    );
  }
  parts.push('</div>');
  return parts.join('');
}

const LISTING_MEDIA_BLOCK_RE = /<div[^>]*class=["'][^"']*listing-media[^"']*["'][^>]*>[\s\S]*?<\/div>/gi;

/** Объявление: фото только в settings.listing_media, в content — только текст. */
function syncListingContentHtml(rawContent, photos, video, composeListing) {
  const html = String(rawContent || '');
  if (composeListing) return html.replace(LISTING_MEDIA_BLOCK_RE, '').trim();
  const block = listingMediaBlockHtml(photos, video);
  if (/listing-media/i.test(html)) {
    return html.replace(
      /<div[^>]*class=["'][^"']*listing-media[^"']*["'][^>]*>[\s\S]*?<\/div>/i,
      block,
    );
  }
  return block;
}

/**
 * Убрать /v/public_id из listing_media (и file_map) всех карточек — после удаления из медиатеки.
 */
async function detachListingMediaByPublicId(publicId) {
  const pid = String(publicId || '').trim();
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(pid)) {
    return { pagesTouched: 0, publicUrl: null };
  }
  const publicUrl = `/v/${pid}`;
  const { rows: pages } = await db.getQuery()(
    `SELECT id, settings, seo, content
     FROM admin_pages_simple
     WHERE settings->'listing_media'->'photos' ? $1
        OR EXISTS (
          SELECT 1
          FROM jsonb_each_text(COALESCE(settings->'listing_media_objfix_file_map', '{}'::jsonb)) m
          WHERE m.value = $1
        )
        OR COALESCE(seo->>'og_image', '') = $1
        OR (COALESCE(content, '') LIKE '%' || $1 || '%')`,
    [publicUrl],
  );
  let pagesTouched = 0;
  for (const page of pages) {
    const settings = page.settings && typeof page.settings === 'object' ? page.settings : {};
    const seo = page.seo && typeof page.seo === 'object' ? page.seo : {};
    const photos = (settings.listing_media?.photos || []).filter((u) => u !== publicUrl);
    const map = { ...(settings.listing_media_objfix_file_map || {}) };
    for (const [file, url] of Object.entries(map)) {
      if (url === publicUrl) delete map[file];
    }
    const video = settings.listing_media?.video ?? null;
    const settingsPatch = {
      listing_media: {
        photos,
        video,
      },
      listing_media_objfix_file_map: map,
      listing_media_draft: photos.length < 8,
    };
    const seoPatch = { ...seo };
    if (seoPatch.og_image === publicUrl) {
      seoPatch.og_image = photos[0] || null;
    }
    const rawContent = typeof page.content === 'string' ? page.content : '';
    const composeListing = settings.compose_mode === 'listing';
    const contentPatch = syncListingContentHtml(rawContent, photos, video, composeListing);
    await db.getQuery()(
      `UPDATE admin_pages_simple
       SET settings = COALESCE(settings, '{}'::jsonb) || $2::jsonb,
           seo = COALESCE(seo, '{}'::jsonb) || $3::jsonb,
           content = $4,
           updated_at = NOW()
       WHERE id = $1`,
      [page.id, JSON.stringify(settingsPatch), JSON.stringify(seoPatch), contentPatch],
    );
    pagesTouched += 1;
  }
  return { pagesTouched, publicUrl };
}

const LISTING_OBJFIX_ROOT = () => String(process.env.OBJFIX_ROOT || '/tmp/objfix-b').trim() || '/tmp/objfix-b';

/** plan B: {pageId}-b-{objfixFile} → удалить /objfix-b/{pageId}/{objfixFile} и убрать из manifest.picked */
async function deleteListingObjfixSourceForMediaRow(row) {
  const fileName = String(row.file_name || '').trim();
  const m = fileName.match(/^(\d+)-b-(.+)$/i);
  if (!m) return { objfixRemoved: false, reason: 'not_listing_b_name' };
  const pageId = parseInt(m[1], 10);
  const objfixFile = m[2].replace(/\\/g, '/').split('/').pop();
  if (!Number.isInteger(pageId) || pageId <= 0 || !objfixFile || objfixFile.includes('..')) {
    return { objfixRemoved: false, reason: 'bad_name' };
  }
  if (row.page_id != null && Number(row.page_id) !== pageId) {
    /* file_name {pageId}-b-* — источник истины для каталога objfix */
  }
  const root = path.resolve(LISTING_OBJFIX_ROOT());
  const dir = path.resolve(root, String(pageId));
  const abs = path.resolve(dir, objfixFile);
  if (!abs.startsWith(`${dir}${path.sep}`) && abs !== dir) {
    return { objfixRemoved: false, reason: 'path_escape' };
  }
  let fileDeleted = false;
  try {
    await fsp.unlink(abs);
    fileDeleted = true;
  } catch (e) {
    if (e.code !== 'ENOENT') {
      return { objfixRemoved: false, reason: String(e.code || e.message) };
    }
  }
  await fsp.unlink(`${abs}.ingest`).catch(() => {});
  const manifestPath = path.join(dir, 'manifest.json');
  try {
    const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
    const picked = manifest.picked || [];
    const nextPicked = picked.filter((p) => p && p.file !== objfixFile);
    if (nextPicked.length !== picked.length) {
      manifest.picked = nextPicked;
      manifest.saved = nextPicked.length;
      if (manifest.ref?.file === objfixFile) manifest.ref = nextPicked[0] || null;
      await fsp.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }
  } catch {
    /* manifest optional */
  }
  const baseStem = objfixFile.replace(/\.[^.]+$/, '');
  for (const ext of ['.png', '.webp', '.gif', '.jpeg']) {
    const alt = `${baseStem}${ext}`;
    if (alt === objfixFile) continue;
    await fsp.unlink(path.join(dir, alt)).catch(() => {});
    await fsp.unlink(path.join(dir, `${alt}.ingest`)).catch(() => {});
  }
  return { objfixRemoved: fileDeleted, pageId, objfixFile };
}

/**
 * Отвязка от объявлений + objfix после удаления строк content_media.
 * Можно вызывать в фоне (медиатека), чтобы DELETE отвечал сразу.
 */
async function runMediaDeleteCleanup({ publicIds = [], objfixRow = null } = {}) {
  const detached = new Set();
  let listingDetach = { pagesTouched: 0 };
  for (const pid of publicIds) {
    const key = String(pid || '').trim();
    if (!key || detached.has(key)) continue;
    detached.add(key);
    const r = await detachListingMediaByPublicId(key);
    listingDetach = {
      pagesTouched: listingDetach.pagesTouched + (r.pagesTouched || 0),
      publicUrl: r.publicUrl || listingDetach.publicUrl,
    };
  }
  const objfixCleanup = objfixRow
    ? await deleteListingObjfixSourceForMediaRow(objfixRow)
    : { objfixRemoved: false, reason: 'skipped' };
  return { listingDetach, objfixCleanup };
}

/**
 * @param {number|string} mediaId
 * @param {{ deferCleanup?: boolean }} [opts]
 * deferCleanup=true — сразу удалить строку/файл, отвязку listing/objfix в setImmediate
 * (ответ медиатеки быстрый). Скрипты/удаление страницы — без defer (по умолчанию).
 */
async function deleteMediaById(mediaId, { deferCleanup = false } = {}) {
  const id = parseInt(mediaId, 10);
  if (!id) return { deleted: false };
  const { rows } = await db.getQuery()(
    `SELECT id, page_id, file_name, public_id, file_hash, storage, file_path, upload_id, status FROM content_media WHERE id = $1`,
    [id]
  );
  if (!rows.length) return { deleted: false };
  const row = rows[0];
  let siblingRows = rows;
  const fileName = String(row.file_name || '').trim();
  if (fileName) {
    const { rows: sameName } = await db.getQuery()(
      `SELECT id, page_id, file_name, public_id, file_hash, storage, file_path, upload_id, status
       FROM content_media WHERE file_name = $1`,
      [fileName],
    );
    if (sameName.length) siblingRows = sameName;
  }

  const publicIds = [];
  const seenPid = new Set();
  for (const sib of siblingRows) {
    const pid = String(sib.public_id || '').trim();
    if (pid && !seenPid.has(pid)) {
      seenPid.add(pid);
      publicIds.push(pid);
    }
  }
  const objfixRow = {
    page_id: row.page_id,
    file_name: row.file_name,
  };

  const deletedIds = [];
  const hashSeen = new Set();
  for (const sib of siblingRows) {
    await db.getQuery()('DELETE FROM content_media WHERE id = $1', [sib.id]);
    deletedIds.push(sib.id);
    if (sib.status === 'pending' && sib.upload_id) {
      await rmDirQuiet(path.join(uploadsContentRoot(), 'tmp', String(sib.upload_id)));
    }
    const hk = `${sib.file_hash || ''}:${sib.file_path || ''}`;
    if (!hashSeen.has(hk)) {
      hashSeen.add(hk);
      await unlinkIfOrphanHash(sib.file_hash, sib.file_path, sib.storage);
    }
  }

  if (deferCleanup) {
    setImmediate(() => {
      runMediaDeleteCleanup({ publicIds, objfixRow }).catch((err) => {
        console.error('[contentMediaStore] deferred delete cleanup failed:', {
          mediaId: id,
          publicIds,
          message: err?.message,
        });
      });
    });
    return {
      deleted: true,
      deletedIds,
      deferredCleanup: true,
      siblingsRemoved: Math.max(0, siblingRows.length - 1),
    };
  }

  const cleanup = await runMediaDeleteCleanup({ publicIds, objfixRow });
  return {
    deleted: true,
    deletedIds,
    listingDetach: cleanup.listingDetach,
    objfixCleanup: cleanup.objfixCleanup,
    deferredCleanup: false,
    siblingsRemoved: Math.max(0, siblingRows.length - 1),
  };
}

/**
 * Удаление из медиатеки-очистки: CMS строка / байты вложения чата или гостя.
 * Сообщение не удаляется — только attachment_data (история с плейсхолдером остаётся).
 */
async function deleteLibraryItem(mediaId, source = 'cms') {
  const id = parseInt(mediaId, 10);
  if (!id) return { deleted: false };
  const src = String(source || 'cms');

  if (src === 'cms') {
    return deleteMediaById(id, { deferCleanup: true });
  }

  if (src === 'chat') {
    const { rowCount } = await db.getQuery()(
      `UPDATE messages
       SET attachment_data = NULL,
           attachment_filename = NULL,
           attachment_mimetype = NULL,
           attachment_size = NULL
       WHERE id = $1
         AND attachment_data IS NOT NULL`,
      [id]
    );
    return { deleted: rowCount > 0 };
  }

  if (src === 'guest') {
    const { rowCount } = await db.getQuery()(
      `UPDATE unified_guest_messages
       SET attachment_data = NULL,
           attachment_filename_encrypted = NULL,
           attachment_mimetype_encrypted = NULL,
           attachment_size = NULL
       WHERE id = $1
         AND attachment_data IS NOT NULL`,
      [id]
    );
    try {
      await db.getQuery()(
        `DELETE FROM media_files WHERE message_id = $1`,
        [id]
      );
    } catch (_) { /* таблица/строки опциональны */ }
    return { deleted: rowCount > 0 };
  }

  return { deleted: false };
}

async function streamChatAttachmentForEditor(req, res, { table, id }) {
  const encryptionUtils = require('../utils/encryptionUtils');
  const { byteaToBuffer, setAttachmentResponseHeaders } = require('../utils/chatMedia');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  let sql;
  let params;
  if (table === 'messages') {
    sql = `SELECT attachment_filename, attachment_mimetype, attachment_size, attachment_data
           FROM messages WHERE id = $1 AND attachment_data IS NOT NULL`;
    params = [id];
  } else {
    sql = `SELECT attachment_size, attachment_data,
                  decrypt_text(attachment_filename_encrypted, $2) AS attachment_filename,
                  decrypt_text(attachment_mimetype_encrypted, $2) AS attachment_mimetype
           FROM unified_guest_messages
           WHERE id = $1 AND attachment_data IS NOT NULL`;
    params = [id, encryptionKey];
  }
  const { rows } = await db.getQuery()(sql, params);
  const row = rows[0];
  if (!row || !row.attachment_data) {
    return res.status(404).json({ success: false, message: 'Вложение не найдено' });
  }
  const buf = byteaToBuffer(row.attachment_data);
  if (!buf || !buf.length) {
    return res.status(404).json({ success: false, message: 'Вложение не найдено' });
  }
  setAttachmentResponseHeaders(res, {
    mime: row.attachment_mimetype,
    filename: row.attachment_filename,
    size: buf.length,
    cacheControl: 'private, max-age=60',
  });
  if (req.method === 'HEAD') return res.end();
  return res.end(buf);
}

function parseRange(rangeHeader, fileSize) {
  let start = 0;
  let end = fileSize - 1;
  let statusCode = 200;
  if (!rangeHeader || fileSize <= 0) {
    return { start, end, statusCode, contentLength: fileSize };
  }
  const parts = String(rangeHeader).replace(/bytes=/i, '').split('-');
  start = parseInt(parts[0], 10);
  end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
  if (Number.isNaN(start) || start < 0 || start >= fileSize || end >= fileSize || end < start) {
    const err = new Error('range');
    err.status = 416;
    err.expose = true;
    err.fileSize = fileSize;
    throw err;
  }
  statusCode = 206;
  return { start, end, statusCode, contentLength: end - start + 1 };
}

function setFileHeaders(res, { mimeType, fileName, fileSize, start, end, statusCode, contentLength }) {
  setSafeMediaHeaders(res, { mime: mimeType, filename: fileName, disposition: statusCode !== 206 });
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', contentLength);
  res.setHeader('Cache-Control', 'public, max-age=31536000');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (statusCode === 206) {
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
  }
}

function streamAbsToResponse(req, res, { abs, mimeType, fileName, fileSize }) {
  if (!abs || !fs.existsSync(abs)) {
    return res.status(404).json({ success: false, message: 'Медиа-файл не найден' });
  }
  const statSize = Number(fileSize) || fs.statSync(abs).size;
  let range;
  try {
    range = parseRange(req.headers.range, statSize);
  } catch (e) {
    if (e.status === 416) {
      res.setHeader('Content-Range', `bytes */${statSize}`);
      return res.status(416).end();
    }
    throw e;
  }
  setFileHeaders(res, {
    mimeType,
    fileName,
    fileSize: statSize,
    start: range.start,
    end: range.end,
    statusCode: range.statusCode,
    contentLength: range.contentLength,
  });
  res.status(range.statusCode);
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(abs, { start: range.start, end: range.end });
  stream.on('error', (err) => {
    console.error('[content-media] stream:', err.message);
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  stream.pipe(res);
}

function streamDiskToResponse(req, res, { filePath, mimeType, fileName, fileSize, absPath = null }) {
  let abs = absPath || null;
  if (!abs) {
    try {
      abs = assertSafeMediaAbs(absFromRel(filePath));
    } catch {
      return res.status(404).json({ success: false, message: 'Медиа-файл не найден' });
    }
  }
  return streamAbsToResponse(req, res, { abs, mimeType, fileName, fileSize });
}

/** ?wm=1 — водяной знак, ?w=&fm= — уменьшенная копия; false — отдать оригинал как есть. */
async function maybeWatermarkAndStream(req, res, row) {
  const mediaWatermarkService = require('./mediaWatermarkService');
  const wantsWm = mediaWatermarkService.wantsWatermark(req);
  const variant = mediaWatermarkService.wantedVariant(req);
  if (!wantsWm && !variant) {
    return false;
  }
  if (!row || row.storage !== 'disk' || !row.file_path) {
    return false;
  }
  if (!mediaWatermarkService.isWatermarkableImage(row.mime_type)) {
    return false;
  }
  try {
    let sourceAbs;
    try {
      sourceAbs = assertSafeMediaAbs(absFromRel(row.file_path));
    } catch {
      return false;
    }
    const wm = wantsWm
      ? await mediaWatermarkService.resolveWatermarkedDiskFile({
        sourceAbs,
        sourceRelPath: row.file_path,
        fileHash: row.file_hash,
        mimeType: row.mime_type,
        fileName: row.file_name,
      })
      : null;
    if (!wm && !variant) return false;
    const base = wm || {
      abs: sourceAbs,
      cacheKey: `o_${String(row.file_hash || row.public_id || row.id || '')}`,
      fileName: row.file_name,
    };
    const out = variant
      ? await mediaWatermarkService.resolveVariantFile({
        sourceAbs: base.abs,
        cacheKey: base.cacheKey,
        width: variant.width,
        format: variant.format,
        fileName: base.fileName,
      })
      : wm;
    streamAbsToResponse(req, res, {
      abs: out.abs,
      mimeType: out.mimeType,
      fileName: out.fileName,
      fileSize: out.fileSize,
    });
    return true;
  } catch (e) {
    console.warn('[content-media] watermark skip:', e.message);
    return false;
  }
}

async function loadReadyMetaById(id) {
  await ensureOwnerUserIdColumn();
  const mediaId = parseInt(id, 10);
  if (!mediaId) return null;
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS} FROM content_media WHERE id = $1`,
    [mediaId]
  );
  const row = rows[0];
  if (!row || (row.status && row.status !== 'ready')) return null;
  return row;
}

async function loadReadyMetaByPublicId(publicId) {
  await ensureOwnerUserIdColumn();
  const pid = String(publicId || '').trim();
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(pid)) return null;
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS} FROM content_media WHERE public_id = $1`,
    [pid]
  );
  const row = rows[0];
  if (!row || (row.status && row.status !== 'ready')) return null;
  return row;
}

async function sendPublicFile(req, res) {
  try {
    const row = await loadReadyMetaByPublicId(req.params.publicId);
    if (!row) return res.status(404).json({ success: false, message: 'Медиа-файл не найден' });
    if (row.storage === 'disk' && row.file_path) {
      if (await maybeWatermarkAndStream(req, res, row)) return;
      return streamDiskToResponse(req, res, {
        filePath: row.file_path,
        mimeType: row.mime_type,
        fileName: row.file_name,
        fileSize: parseInt(row.file_size, 10) || 0,
      });
    }
    const wmQ = require('./mediaWatermarkService').wantsWatermark(req) ? '?wm=1' : '';
    return res.redirect(302, `/api/uploads/media/${row.id}/file${wmQ}`);
  } catch (e) {
    console.error('[content-media] /api/v:', e);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: 'Ошибка чтения файла' });
    }
  }
}

async function insertDiskRow({
  publicId,
  filePath,
  fileName,
  mimeType,
  fileSize,
  fileHash,
  mediaType,
  authorAddress,
  pageId,
  uploadId = null,
  status = 'ready',
  partsJson = null,
  expiresAt = null,
  ownerUserId = null,
}) {
  await ensureOwnerUserIdColumn();
  const ownerId = ownerUserId != null && Number.isInteger(Number(ownerUserId)) && Number(ownerUserId) > 0
    ? Number(ownerUserId)
    : null;
  const { rows } = await db.getQuery()(
    `INSERT INTO content_media (
       file_data, file_name, mime_type, file_size, file_hash, media_type,
       author_address, page_id, public_id, storage, file_path, upload_id,
       status, parts_json, expires_at, owner_user_id
     ) VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, 'disk', $9, $10, $11, $12, $13, $14)
     RETURNING ${META_COLUMNS}`,
    [
      fileName,
      mimeType,
      fileSize,
      fileHash,
      mediaType,
      String(authorAddress || '').trim() || 'system',
      pageId || null,
      publicId,
      filePath,
      uploadId,
      status,
      partsJson ? JSON.stringify(partsJson) : null,
      expiresAt,
      ownerId,
    ]
  );
  return rows[0];
}

async function ingestOneShotFromPath({
  tmpPath,
  originalName,
  mimeType,
  size,
  authorAddress,
  pageId,
  ownerUserId = null,
  purpose = null,
  forceOneShot = false,
  idempotencyKey = null,
}) {
  await ensureOwnerUserIdColumn();
  const kind = limits.isAllowedCmsMime(mimeType, originalName);
  if (!kind) {
    await unlinkQuiet(tmpPath);
    throw httpError(400, 'UNSUPPORTED_TYPE', 'Разрешены изображения, видео и аудио указанных форматов');
  }
  const bytes = Number(size) || 0;
  const max = limits.maxBytesForKind(kind, { purpose });
  if (bytes <= 0 || bytes > max) {
    await unlinkQuiet(tmpPath);
    throw httpError(413, 'MEDIA_TOO_LARGE', purpose === 'listing' && kind === 'video'
      ? 'Видео объявления слишком большое (макс. 80 МБ)'
      : 'Файл слишком большой');
  }
  if (!forceOneShot && limits.shouldUseChunked(kind, bytes)) {
    await unlinkQuiet(tmpPath);
    throw httpError(413, 'USE_CHUNKED_UPLOAD', 'Для этого файла нужна загрузка частями');
  }

  const existingEffect = await findReadyByIdempotencyKey(idempotencyKey);
  if (existingEffect) {
    await unlinkQuiet(tmpPath);
    return { row: existingEffect, isDuplicate: true, skipped: 'already_done' };
  }

  const fileHash = await hashFile(tmpPath);
  const targetPageId = Number(pageId);
  if (purpose === 'listing' && Number.isInteger(targetPageId) && targetPageId > 0) {
    const onPage = await findReadyByHashForPage(fileHash, targetPageId);
    if (onPage) {
      const bound = await bindMediaIdempotencyKey(idempotencyKey, onPage.id);
      await unlinkQuiet(tmpPath);
      return {
        row: bound || onPage,
        isDuplicate: true,
        skipped: 'listing_page_hash',
      };
    }
  }
  const existing = await findReadyByHash(fileHash);
  if (existing) {
    const listingPhoto = purpose === 'listing';
    const ownerPageId = Number(existing.page_id);
    const targetPageId = Number(pageId);
    const sameListingPage = listingPhoto
      && Number.isInteger(targetPageId) && targetPageId > 0
      && ownerPageId === targetPageId;
    const reuseHash = !listingPhoto || sameListingPage;
    if (reuseHash) {
      const bound = await bindMediaIdempotencyKey(idempotencyKey, existing.id);
      await unlinkQuiet(tmpPath);
      return {
        row: bound || existing,
        isDuplicate: true,
        skipped: bound ? 'already_done' : null,
      };
    }
    if (listingPhoto && existing.file_path) {
      await unlinkQuiet(tmpPath);
      const publicId = await uniquePublicId();
      const row = await insertDiskRow({
        publicId,
        filePath: existing.file_path,
        fileName: originalName || 'unnamed',
        mimeType,
        fileSize: bytes,
        fileHash,
        mediaType: kind,
        authorAddress,
        pageId,
        ownerUserId,
      });
      const bound = await bindMediaIdempotencyKey(idempotencyKey, row.id);
      if (bound && bound.id !== row.id) {
        await db.getQuery()('DELETE FROM content_media WHERE id = $1', [row.id]);
        return { row: bound, isDuplicate: true, skipped: 'already_done' };
      }
      return { row, isDuplicate: false, skipped: 'listing_hash_alias' };
    }
  }

  const ext = extFromName(originalName, mimeType);
  const moved = await moveToFinal(tmpPath, ext);
  const publicId = await uniquePublicId();
  try {
    const row = await insertDiskRow({
      publicId,
      filePath: moved.rel,
      fileName: originalName || 'unnamed',
      mimeType,
      fileSize: bytes,
      fileHash,
      mediaType: kind,
      authorAddress,
      pageId,
      ownerUserId,
    });
    const bound = await bindMediaIdempotencyKey(idempotencyKey, row.id);
    if (bound && bound.id !== row.id) {
      await db.getQuery()('DELETE FROM content_media WHERE id = $1', [row.id]);
      await unlinkQuiet(moved.abs);
      return { row: bound, isDuplicate: true, skipped: 'already_done' };
    }
    return { row, isDuplicate: false, skipped: null };
  } catch (e) {
    await unlinkQuiet(moved.abs);
    throw e;
  }
}

function tmpUploadDir(uploadId) {
  return path.join(uploadsContentRoot(), 'tmp', String(uploadId));
}

function partFileName(partNumber) {
  return `part-${String(partNumber).padStart(4, '0')}`;
}

async function initChunkedUpload({
  fileName,
  mimeType,
  size,
  pageId,
  authorAddress,
  ownerUserId = null,
  purpose = null,
}) {
  await ensureOwnerUserIdColumn();
  const kind = limits.isAllowedCmsMime(mimeType, fileName);
  if (!kind) {
    throw httpError(400, 'UNSUPPORTED_TYPE', 'Разрешены изображения, видео и аудио указанных форматов');
  }
  const bytes = Number(size) || 0;
  if (bytes <= 0) throw httpError(400, 'INVALID_SIZE', 'Некорректный размер файла');
  if (bytes > limits.maxBytesForKind(kind, { purpose })) {
    throw httpError(413, 'MEDIA_TOO_LARGE', purpose === 'listing' && kind === 'video'
      ? 'Видео объявления слишком большое (макс. 80 МБ)'
      : 'Файл слишком большой');
  }
  const totalParts = Math.ceil(bytes / limits.PART_SIZE);
  if (totalParts > limits.MAX_PARTS) {
    throw httpError(413, 'MEDIA_TOO_LARGE', 'Слишком много частей');
  }
  const uploadId = crypto.randomUUID();
  const publicId = await uniquePublicId();
  const expiresAt = new Date(Date.now() + limits.UPLOAD_TTL_MS);
  const partsJson = {
    totalParts,
    partSize: limits.PART_SIZE,
    size: bytes,
    mimeType,
    fileName: fileName || 'unnamed',
    purpose: purpose || null,
    received: {},
  };
  await ensureDir(tmpUploadDir(uploadId));
  const row = await insertDiskRow({
    publicId,
    filePath: path.posix.join('uploads', 'content', 'tmp', uploadId),
    fileName: fileName || 'unnamed',
    mimeType,
    fileSize: bytes,
    fileHash: null,
    mediaType: kind,
    authorAddress,
    pageId,
    uploadId,
    status: 'pending',
    partsJson,
    expiresAt,
    ownerUserId,
  });
  return {
    uploadId,
    publicId: row.public_id,
    mediaId: row.id,
    partSize: limits.PART_SIZE,
    totalParts,
    expiresAt,
    status: 'pending',
  };
}

async function loadPendingByUploadId(uploadId) {
  await ensureOwnerUserIdColumn();
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS}, parts_json FROM content_media WHERE upload_id = $1`,
    [String(uploadId || '')]
  );
  const row = rows[0];
  if (!row) throw httpError(404, 'UPLOAD_NOT_FOUND', 'Сессия загрузки не найдена');
  if (row.status !== 'pending') throw httpError(409, 'NOT_PENDING', 'Загрузка уже завершена или отменена');
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    throw httpError(409, 'EXPIRED', 'Сессия загрузки истекла');
  }
  return row;
}

async function putPart({ uploadId, partNumber, body }) {
  const row = await loadPendingByUploadId(uploadId);
  const meta = row.parts_json || {};
  const totalParts = Number(meta.totalParts) || 0;
  const n = parseInt(partNumber, 10);
  if (!n || n < 1 || n > totalParts) {
    throw httpError(400, 'BAD_PART', 'Некорректный номер части');
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || []);
  const expected = n === totalParts
    ? (Number(meta.size) - (totalParts - 1) * limits.PART_SIZE)
    : limits.PART_SIZE;
  if (buf.length > limits.PART_SIZE) {
    throw httpError(413, 'PART_TOO_LARGE', 'Часть больше 8 МиБ');
  }
  if (n === totalParts) {
    if (buf.length < 1 || buf.length > limits.PART_SIZE) {
      throw httpError(400, 'BAD_PART_SIZE', `Ожидался размер последней части 1…${limits.PART_SIZE}`);
    }
  } else if (buf.length !== expected) {
    throw httpError(400, 'BAD_PART_SIZE', `Ожидался размер части ${expected}`);
  }
  const dir = tmpUploadDir(uploadId);
  await ensureDir(dir);
  const partPath = path.join(dir, partFileName(n));
  await fsp.writeFile(partPath, buf);
  const etag = crypto.createHash('sha256').update(buf).digest('hex');
  const received = { ...(meta.received || {}) };
  received[String(n)] = { size: buf.length, etag };
  const next = { ...meta, received };
  await db.getQuery()(
    `UPDATE content_media SET parts_json = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
    [JSON.stringify(next), row.id]
  );
  return { partNumber: n, size: buf.length, etag };
}

function receivedList(meta, uploadId) {
  const diskReceived = [];
  const dir = tmpUploadDir(uploadId);
  const totalParts = Number(meta.totalParts) || 0;
  for (let i = 1; i <= totalParts; i++) {
    const p = path.join(dir, partFileName(i));
    if (fs.existsSync(p)) diskReceived.push(i);
  }
  return diskReceived;
}

async function getUploadStatus(uploadId) {
  const row = await loadPendingByUploadId(uploadId);
  const meta = row.parts_json || {};
  const received = receivedList(meta, uploadId);
  let bytesReceived = 0;
  for (const n of received) {
    const st = fs.statSync(path.join(tmpUploadDir(uploadId), partFileName(n)));
    bytesReceived += st.size;
  }
  return {
    status: row.status,
    received,
    bytesReceived,
    totalParts: Number(meta.totalParts) || 0,
    expiresAt: row.expires_at,
  };
}

async function concatParts(uploadId, totalParts, destAbs) {
  await ensureDir(path.dirname(destAbs));
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(destAbs);
  try {
    for (let i = 1; i <= totalParts; i++) {
      const partPath = path.join(tmpUploadDir(uploadId), partFileName(i));
      if (!fs.existsSync(partPath)) {
        throw httpError(409, 'MISSING_PART', `Нет части ${i}`);
      }
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(partPath);
        rs.on('data', (chunk) => hash.update(chunk));
        rs.on('error', reject);
        rs.on('end', resolve);
        rs.pipe(out, { end: false });
      });
    }
    await new Promise((resolve, reject) => {
      out.end((err) => (err ? reject(err) : resolve()));
    });
  } catch (e) {
    out.destroy();
    await unlinkQuiet(destAbs);
    throw e;
  }
  return hash.digest('hex');
}

async function completeUpload(uploadId, clientParts) {
  const row = await loadPendingByUploadId(uploadId);
  const meta = row.parts_json || {};
  const totalParts = Number(meta.totalParts) || 0;
  const received = receivedList(meta, uploadId);
  if (received.length !== totalParts) {
    throw httpError(409, 'INCOMPLETE', 'Загружены не все части');
  }
  if (Array.isArray(clientParts) && clientParts.length) {
    for (const p of clientParts) {
      const rec = (meta.received || {})[String(p.partNumber)];
      if (p.etag && rec && rec.etag && p.etag !== rec.etag) {
        throw httpError(409, 'ETAG_MISMATCH', `Несовпадение etag части ${p.partNumber}`);
      }
    }
  }
  const ext = extFromName(meta.fileName || row.file_name, meta.mimeType || row.mime_type);
  const uuid = crypto.randomUUID();
  const rel = relMediaPath(uuid, ext);
  const abs = absFromRel(rel);
  const fileHash = await concatParts(uploadId, totalParts, abs);
  const stat = await fsp.stat(abs);
  if (Number(meta.size) && stat.size !== Number(meta.size)) {
    await unlinkQuiet(abs);
    throw httpError(409, 'SIZE_MISMATCH', 'Размер сборки не совпал');
  }

  const existing = await findReadyByHash(fileHash);
  if (existing && existing.id !== row.id) {
    await unlinkQuiet(abs);
    await rmDirQuiet(tmpUploadDir(uploadId));
    await db.getQuery()('DELETE FROM content_media WHERE id = $1', [row.id]);
    return { row: existing, isDuplicate: true };
  }

  await db.getQuery()(
    `UPDATE content_media SET
       file_hash = $1,
       file_size = $2,
       file_path = $3,
       storage = 'disk',
       file_data = NULL,
       status = 'ready',
       parts_json = NULL,
       expires_at = NULL,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = $4`,
    [fileHash, stat.size, rel, row.id]
  );
  await rmDirQuiet(tmpUploadDir(uploadId));
  const { rows } = await db.getQuery()(
    `SELECT ${META_COLUMNS} FROM content_media WHERE id = $1`,
    [row.id]
  );
  return { row: rows[0], isDuplicate: false };
}

async function abortUpload(uploadId) {
  const { rows } = await db.getQuery()(
    `SELECT id, upload_id, status FROM content_media WHERE upload_id = $1`,
    [String(uploadId || '')]
  );
  if (!rows.length) return { aborted: false };
  const row = rows[0];
  await rmDirQuiet(tmpUploadDir(row.upload_id));
  await db.getQuery()('DELETE FROM content_media WHERE id = $1', [row.id]);
  return { aborted: true };
}

async function gcExpiredUploads() {
  let rows = [];
  try {
    const result = await db.getQuery()(
      `SELECT id, upload_id FROM content_media
       WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < NOW()`
    );
    rows = result.rows;
  } catch (e) {
    return { cleaned: 0 };
  }
  for (const row of rows) {
    try {
      await abortUpload(row.upload_id);
    } catch (e) {
      console.warn('[content-media] gc abort', row.upload_id, e.message);
    }
  }
  return { cleaned: rows.length };
}

function uploadResponse(row, extra = {}) {
  return {
    id: row.id,
    url: publicFileUrl(row),
    publicId: row.public_id || null,
    type: row.media_type,
    filename: row.file_name,
    originalName: row.file_name,
    mimeType: row.mime_type,
    size: row.file_size,
    hash: row.file_hash,
    ...extra,
  };
}

module.exports = {
  META_COLUMNS,
  generatePublicId,
  publicFileUrl,
  toListItem,
  listMedia,
  deleteMediaById,
  detachListingMediaByPublicId,
  syncListingContentHtml,
  deleteLibraryItem,
  streamChatAttachmentForEditor,
  mimeToMediaType,
  streamDiskToResponse,
  maybeWatermarkAndStream,
  loadReadyMetaById,
  loadReadyMetaByPublicId,
  sendPublicFile,
  ingestOneShotFromPath,
  initChunkedUpload,
  putPart,
  getUploadStatus,
  completeUpload,
  abortUpload,
  gcExpiredUploads,
  uploadResponse,
  httpError,
  parseRange,
};
