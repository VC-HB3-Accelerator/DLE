/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Публичный адрес ленты объявлений (ТЗ/выполненные/TZ_LISTINGS_URL_RENAME.ru.md). Копия для Vite:
 * frontend/src/constants/listingsPath.js. API (/api/pages/blog/…) и папка готовых страниц dist/blog не меняются.
 */

const LISTINGS_PATH = '/obyavleniya';

function listingPath(slug) {
  return `${LISTINGS_PATH}/${encodeURIComponent(String(slug || '').trim())}`;
}

module.exports = { LISTINGS_PATH, listingPath };
