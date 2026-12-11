/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Заголовок объявления ленты (ТЗ TZ_BLOG_LISTING_SEO).
 */

/** Окончание Meta Title (<title>); в H1 на странице его нет. */
export const LISTING_META_TITLE_SUFFIX = ' | Маркетплейс для бизнеса — B2-B4.COM';

/** Значение-заглушка фильтра «Бренд» — в заголовок не идёт. */
const BRAND_PLACEHOLDER = 'другой бренд';

/** Заглушки из поля названия (не попадают в title / meta). */
const TITLE_PLACEHOLDER_WORDS = ['текст', 'описание'];

/** Пробелы и слова-заглушки; \\b в JS не работает с кириллицей. */
export function normalizeListingTitleBase(base) {
  let s = String(base || '')
    .replace(/\s*·\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const word of TITLE_PLACEHOLDER_WORDS) {
    const re = new RegExp(`(^|\\s)${word}(?=\\s|$)`, 'giu');
    s = s.replace(re, ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

/** Заголовок для предпросмотра = Meta Title без суффикса сайта. */
export function buildListingPreviewTitle(base, entries) {
  const meta = buildListingMetaTitle(base, entries);
  if (!meta) return '';
  return meta.endsWith(LISTING_META_TITLE_SUFFIX)
    ? meta.slice(0, -LISTING_META_TITLE_SUFFIX.length).trim()
    : meta.trim();
}

/**
 * «Бренд Модель — Раздел · Сделка · …».
 * entries — [{ key, value }] в порядке filter_keys раздела.
 * Бренд не дублируется, если уже есть в названии; одинаковые теги — один раз.
 */
export function buildListingTitle(base, sectionLabel, entries) {
  const name = normalizeListingTitleBase(base);
  const nameLower = name.toLowerCase();
  const seen = new Set();
  const tags = [];
  const push = (tag) => {
    const text = String(tag || '').trim();
    const k = text.toLowerCase();
    if (!text || seen.has(k)) return;
    seen.add(k);
    tags.push(text);
  };
  push(sectionLabel);
  for (const { key, value } of entries || []) {
    const v = String(value || '').trim();
    if (!key || !v) continue;
    if (key === 'Бренд'
      && (v.toLowerCase() === BRAND_PLACEHOLDER || nameLower.includes(v.toLowerCase()))) continue;
    push(v);
  }
  if (!tags.length) return name;
  const parts = [name, ...tags].filter(Boolean);
  return parts.join(' · ');
}

/** <title> объявления: полное название + окончание сайта (seo.title из БД не используется). */
export function listingMetaTitle(title) {
  const text = String(title || '').trim();
  return text ? `${text}${LISTING_META_TITLE_SUFFIX}` : '';
}

/** Видимый заголовок объявления (лента, H1): Meta Title без окончания; иначе полный title. */
export function listingDisplayTitle(title, seoTitle) {
  const meta = String(seoTitle || '').trim();
  if (meta.endsWith(LISTING_META_TITLE_SUFFIX)) {
    const short = meta.slice(0, -LISTING_META_TITLE_SUFFIX.length).trim();
    if (short) return short;
  }
  return String(title || '').trim();
}

function stemRu(word) {
  return String(word || '').toLowerCase().replace(/[аяыиеоуюйьэё]+$/u, '');
}

/** Тип уже есть в названии («Мусоровоз … » + «Мусоровозы»): все значимые слова типа найдены по корню. */
function typeInName(nameLower, type) {
  const words = String(type || '').split(/\s+/).filter((w) => w.length >= 4 && !/\d/.test(w));
  if (!words.length) return false;
  return words.every((w) => {
    const stem = stemRu(w);
    return stem.length >= 4 && nameLower.includes(stem);
  });
}

/**
 * Meta Title (<title>): «Бренд Модель · Тип · Состояние | …».
 * H1 остаётся полным (buildListingTitle); бренд — в начало, если его нет в названии.
 */
export function buildListingMetaTitle(base, entries) {
  let name = normalizeListingTitleBase(base);
  const map = {};
  for (const { key, value } of entries || []) {
    const v = String(value || '').trim();
    if (key && v && !(key in map)) map[key] = v;
  }
  const brand = map['Бренд'] || '';
  if (brand && brand.toLowerCase() !== BRAND_PLACEHOLDER
    && !name.toLowerCase().includes(brand.toLowerCase())) {
    name = name ? `${brand} ${name}` : brand;
  }
  const nameLower = name.toLowerCase();
  const type = map['Тип'] && !typeInName(nameLower, map['Тип']) ? map['Тип'] : '';
  const tags = [type, map['Состояние']]
    .filter(Boolean)
    .filter((tag, i, arr) => arr.findIndex((x) => x.toLowerCase() === tag.toLowerCase()) === i);
  const parts = [name, ...tags].filter(Boolean);
  const text = parts.join(' · ');
  return text ? `${text}${LISTING_META_TITLE_SUFFIX}` : '';
}
