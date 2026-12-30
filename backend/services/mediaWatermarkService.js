/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Водяной знак логотипом сайта (sidebar_notice.og_image_url) на публичных фото объявлений.
 * Оригинал на диске не меняется; кэш: uploads/content/wm/
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const OPACITY = 0.02;
const LOGO_WIDTH_RATIO = 0.2;
const WM_STYLE_VERSION = 'c02'; // менять при смене opacity/позиции — инвалидация кэша

/** Уменьшенные копии ?w=&fm=: только эти значения, иначе кэш раздувается произвольными запросами. */
const VARIANT_WIDTHS = Object.freeze([480, 800, 1200]);
const VARIANT_FORMATS = Object.freeze({ webp: { mimeType: 'image/webp', quality: 78 } });
const VARIANT_STYLE_VERSION = 'v1'; // менять при смене качества — инвалидация кэша

function backendRoot() {
  return path.join(__dirname, '..');
}

function wmRoot() {
  return path.join(backendRoot(), 'uploads', 'content', 'wm');
}

function variantRoot() {
  return path.join(backendRoot(), 'uploads', 'content', 'variants');
}

function wantsWatermark(req) {
  const raw = req?.query?.wm;
  if (raw == null || raw === '') return false;
  const v = String(raw).toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

/** { width, format } из ?w=480|800|1200&fm=webp; иначе null. */
function wantedVariant(req) {
  const width = Number.parseInt(String(req?.query?.w ?? ''), 10);
  const format = String(req?.query?.fm || '').toLowerCase();
  if (!VARIANT_WIDTHS.includes(width) || !VARIANT_FORMATS[format]) return null;
  return { width, format };
}

function isWatermarkableImage(mimeType) {
  const mime = String(mimeType || '').toLowerCase();
  if (!mime.startsWith('image/')) return false;
  if (mime.includes('svg')) return false;
  if (mime.includes('gif')) return false; // animated gif — не трогаем
  return true;
}

/**
 * Добавляет ?wm=1 к URL медиа (/v/... или /api/uploads/media/.../file).
 */
function withListingWatermark(url) {
  if (!url || typeof url !== 'string') return url;
  const s = String(url).trim();
  if (!s || s.startsWith('data:') || s.startsWith('blob:')) return s;
  if (!/\/v\/[A-Za-z0-9_-]+/.test(s) && !/\/api\/uploads\/media\/\d+\/file/.test(s)) {
    return s;
  }
  if (/[?&]wm=/.test(s)) return s;
  return `${s}${s.includes('?') ? '&' : '?'}wm=1`;
}

/** Логотип для wm: не ходим в БД/диск на каждый кадр. */
let logoResolveCache = { at: 0, abs: undefined };
const LOGO_RESOLVE_TTL_MS = Number(process.env.WM_LOGO_CACHE_TTL_MS || 300000);

async function resolveLogoAbs() {
  const now = Date.now();
  if (logoResolveCache.abs !== undefined && now - logoResolveCache.at < LOGO_RESOLVE_TTL_MS) {
    return logoResolveCache.abs;
  }

  const sidebarNoticeService = require('./sidebarNoticeService');
  const notice = await sidebarNoticeService.getNotice();
  if (notice.hideOgImage) {
    logoResolveCache = { at: now, abs: null };
    return null;
  }

  let rel = String(notice.ogImageUrl || '').trim();
  if (!rel || rel === '/og-default.png' || rel.endsWith('/og-default.png')) {
    logoResolveCache = { at: now, abs: null };
    return null;
  }

  if (/^https?:\/\//i.test(rel)) {
    // Внешний URL — не кэшируем локально в v1
    logoResolveCache = { at: now, abs: null };
    return null;
  }

  const normalized = rel.startsWith('/') ? rel.slice(1) : rel;
  let resolved = null;
  if (normalized.startsWith('uploads/')) {
    const abs = path.resolve(backendRoot(), normalized);
    if (fs.existsSync(abs)) resolved = abs;
  }
  if (!resolved && (rel === '/og-default.png' || normalized === 'og-default.png')) {
    const candidates = [
      path.join(backendRoot(), '..', 'frontend', 'public', 'og-default.png'),
      path.join(backendRoot(), 'public', 'og-default.png'),
      path.join(backendRoot(), 'uploads', 'logos', 'default-token.svg'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && !c.endsWith('.svg')) {
        resolved = c;
        break;
      }
    }
  }
  if (!resolved) {
    const abs = path.resolve(backendRoot(), normalized);
    resolved = fs.existsSync(abs) ? abs : null;
  }
  logoResolveCache = { at: now, abs: resolved };
  return resolved;
}

function logoCacheKey(logoAbs) {
  try {
    const st = fs.statSync(logoAbs);
    return crypto
      .createHash('sha1')
      .update(`${logoAbs}:${st.mtimeMs}:${st.size}:${WM_STYLE_VERSION}`)
      .digest('hex')
      .slice(0, 12);
  } catch {
    return 'nologo';
  }
}

async function buildFadedLogo(logoAbs, targetWidth) {
  const cacheKey = `${logoAbs}|${targetWidth}`;
  if (fadedLogoCache.has(cacheKey)) return fadedLogoCache.get(cacheKey);

  const sharp = require('sharp');
  const resized = await sharp(logoAbs)
    .resize({ width: Math.max(24, targetWidth), withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data, info } = resized;
  for (let i = 3; i < data.length; i += 4) {
    data[i] = Math.round(data[i] * OPACITY);
  }
  const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
  if (fadedLogoCache.size > 32) fadedLogoCache.clear();
  fadedLogoCache.set(cacheKey, buf);
  return buf;
}

/**
 * Возвращает абсолютный путь к файлу для отдачи (watermarked или оригинал).
 * @returns {Promise<{ abs: string, mimeType: string, fileName: string, fileSize: number }|null>}
 */
async function resolveWatermarkedDiskFile({
  sourceRelPath,
  sourceAbs,
  fileHash,
  mimeType,
  fileName,
}) {
  if (!isWatermarkableImage(mimeType)) return null;

  let abs = sourceAbs;
  if (!abs && sourceRelPath) {
    abs = path.resolve(backendRoot(), String(sourceRelPath).replace(/^\//, ''));
  }
  if (!abs || !fs.existsSync(abs)) return null;

  const logoAbs = await resolveLogoAbs();
  if (!logoAbs) return null;

  const sharp = require('sharp');
  const hash = String(fileHash || crypto.createHash('sha1').update(abs).digest('hex')).replace(/[^a-f0-9]/gi, '');
  const key = `${hash || 'x'}_${logoCacheKey(logoAbs)}`;
  const aa = key.slice(0, 2);
  const cacheAbs = path.join(wmRoot(), aa, `${key}.jpg`);

  if (fs.existsSync(cacheAbs)) {
    const st = fs.statSync(cacheAbs);
    return {
      abs: cacheAbs,
      cacheKey: key,
      mimeType: 'image/jpeg',
      fileName: String(fileName || 'image').replace(/\.[^.]+$/, '') + '.wm.jpg',
      fileSize: st.size,
    };
  }

  if (!wmJobs.has(cacheAbs)) {
    wmJobs.set(
      cacheAbs,
      (async () => {
        if (fs.existsSync(cacheAbs)) return;
        await fsp.mkdir(path.dirname(cacheAbs), { recursive: true });
        const meta = await sharp(abs).metadata();
        const w = meta.width || 800;
        const logoW = Math.round(w * LOGO_WIDTH_RATIO);
        const fadedLogo = await buildFadedLogo(logoAbs, logoW);

        const tmp = `${cacheAbs}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        try {
          await sharp(abs)
            .rotate()
            .composite([{ input: fadedLogo, gravity: 'center', blend: 'over' }])
            .jpeg({ quality: 88, mozjpeg: true })
            .toFile(tmp);
          await fsp.rename(tmp, cacheAbs);
        } catch (e) {
          await fsp.rm(tmp, { force: true });
          throw e;
        }
      })().finally(() => wmJobs.delete(cacheAbs))
    );
  }
  await wmJobs.get(cacheAbs);

  const st = fs.statSync(cacheAbs);
  return {
    abs: cacheAbs,
    cacheKey: key,
    mimeType: 'image/jpeg',
    fileName: String(fileName || 'image').replace(/\.[^.]+$/, '') + '.wm.jpg',
    fileSize: st.size,
  };
}

/** Один файл не кодируем параллельно: второй запрос ждёт первый. */
const variantJobs = new Map();
const wmJobs = new Map();
const fadedLogoCache = new Map(); // `${logoAbs}|${targetWidth}` → Buffer

async function buildVariantFile(sourceAbs, cacheAbs, width, format) {
  const sharp = require('sharp');
  await fsp.mkdir(path.dirname(cacheAbs), { recursive: true });
  const tmp = `${cacheAbs}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    await sharp(sourceAbs)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .toFormat(format, { quality: VARIANT_FORMATS[format].quality })
      .toFile(tmp);
    await fsp.rename(tmp, cacheAbs);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

/**
 * Уменьшенная копия файла (обычно уже с водяным знаком). Оригинал не меняется; кэш: uploads/content/variants/
 * @returns {Promise<{ abs: string, mimeType: string, fileName: string, fileSize: number }>}
 */
async function resolveVariantFile({ sourceAbs, cacheKey, width, format, fileName }) {
  const safeKey = String(cacheKey || '').replace(/[^A-Za-z0-9_]/g, '')
    || crypto.createHash('sha1').update(sourceAbs).digest('hex');
  const cacheAbs = path.join(
    variantRoot(),
    safeKey.slice(0, 2),
    `${safeKey}_${VARIANT_STYLE_VERSION}_w${width}.${format}`
  );
  if (!fs.existsSync(cacheAbs)) {
    if (!variantJobs.has(cacheAbs)) {
      variantJobs.set(
        cacheAbs,
        buildVariantFile(sourceAbs, cacheAbs, width, format).finally(() => variantJobs.delete(cacheAbs))
      );
    }
    await variantJobs.get(cacheAbs);
  }
  return {
    abs: cacheAbs,
    mimeType: VARIANT_FORMATS[format].mimeType,
    fileName: `${String(fileName || 'image').replace(/\.[^.]+$/, '')}.w${width}.${format}`,
    fileSize: fs.statSync(cacheAbs).size,
  };
}

module.exports = {
  VARIANT_WIDTHS,
  wantsWatermark,
  wantedVariant,
  isWatermarkableImage,
  withListingWatermark,
  resolveLogoAbs,
  resolveWatermarkedDiskFile,
  resolveVariantFile,
};
