/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Локальные URL медиа CMS (числовой file + короткий /api/v/ и /v/).
 */

export function isLocalCmsMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const baseOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://local.invalid';
    const parsed = new URL(url, baseOrigin);
    if (parsed.origin !== baseOrigin) return false;
    return (
      /^\/api\/uploads\/media\/\d+\/file\/?$/i.test(parsed.pathname)
      || /^\/api\/v\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
      || /^\/v\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function isAllowedCmsIframeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      (host === 'www.youtube.com'
        || host === 'youtube.com'
        || host === 'www.youtube-nocookie.com')
      && /^\/embed\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function toRelativeCmsMediaUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/')) return url;
  try {
    const parsed = new URL(url, window.location.origin);
    if (isLocalCmsMediaUrl(parsed.pathname)) return parsed.pathname;
  } catch {
    /* keep as-is */
  }
  return url;
}

/** Ширины, которые отдаёт backend/services/mediaWatermarkService.js. */
const LISTING_VARIANT_WIDTHS = [480, 800, 1200];

/**
 * srcset WebP для /v/<id> без водяного знака.
 * Для ?wm=1 — пусто: браузер берёт JPEG с диска (кэш wm), без холодного sharp webp.
 */
export function listingImageSrcset(url) {
  const raw = String(url || '');
  if (!/\/v\/[A-Za-z0-9_-]+/.test(raw)) return '';
  if (/[?&]wm=/.test(raw)) return '';
  const sep = raw.includes('?') ? '&' : '?';
  return LISTING_VARIANT_WIDTHS.map((w) => `${raw}${sep}w=${w}&fm=webp ${w}w`).join(', ');
}

/**
 * Один вариант WebP для LCP. На ?wm=1 оставляем JPEG с водяным знаком —
 * иначе первый кадр ждёт cold sharp (секунды).
 */
export function listingVariantUrl(url, width = 480) {
  const raw = String(url || '').trim();
  if (!raw || !LISTING_VARIANT_WIDTHS.includes(width)) return raw;
  if (!/\/v\/[A-Za-z0-9_-]+/.test(raw) && !/\/api\/uploads\/media\/\d+\/file/.test(raw)) {
    return raw;
  }
  if (/[?&]wm=/.test(raw)) return raw;
  const sep = raw.includes('?') ? '&' : '?';
  if (/[?&]w=/.test(raw)) return raw;
  return `${raw}${sep}w=${width}&fm=webp`;
}
