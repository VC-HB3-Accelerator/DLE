/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Публичный адрес ленты объявлений (ТЗ/выполненные/TZ_LISTINGS_URL_RENAME.ru.md). Старый /blog… — 301 в nginx
 * и переадресация в роутере. API (/api/pages/blog/…) и папка готовых страниц dist/blog не меняются.
 */

export const LISTINGS_PATH = '/obyavleniya';

/** Slug раздела ленты — не карточка объявления (/obyavleniya/:slug → ?section=). */
export const BLOG_FEED_SECTION_SLUGS = new Set([]);

export function listingPath(slug) {
  return `${LISTINGS_PATH}/${encodeURIComponent(String(slug || '').trim())}`;
}

/** Лента или карточка объявления */
export function isListingsPath(path) {
  const p = String(path || '');
  return p === LISTINGS_PATH || p.startsWith(`${LISTINGS_PATH}/`) || p.startsWith(`${LISTINGS_PATH}?`);
}
