/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Слайды страниц информационного раздела «О компании» (settings.info_slides):
 * { type: 'text', html } — из редактора TipTap, чистится как HTML CMS;
 * { type: 'image', url, alt } — загруженная картинка (медиа CMS).
 * content страницы собирается из слайдов — для поиска и ботов.
 * settings.listing_carousel_tail — слайды карточки идут в хвост карусели объявлений.
 */

const { INFO_SECTION_SLUGS, isInfoSection } = require('../constants/infoSections');
const { sanitizeCmsHtml, isLocalCmsMediaUrl } = require('../utils/sanitizeCmsHtml');

const LIMITS = Object.freeze({ slides: 20, html: 20000, alt: 200 });
const TAIL_FLAG = 'listing_carousel_tail';

function infoError(message) {
  return Object.assign(new Error(message), { status: 400, expose: true, field: 'info_slides' });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const hasText = (html) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim() !== ''
  || /<(img|video|iframe)\b/i.test(html);

/**
 * @param {unknown} raw
 * @returns {Promise<Array<{type:'text',html:string}|{type:'image',url:string,alt:string}>>}
 */
async function normalizeInfoSlides(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw infoError('Слайды должны быть списком');
  if (raw.length > LIMITS.slides) throw infoError(`Не больше ${LIMITS.slides} слайдов`);
  const out = [];
  for (const [idx, slide] of raw.entries()) {
    const s = slide && typeof slide === 'object' ? slide : {};
    if (s.type === 'image') {
      const url = String(s.url || '').trim();
      if (!isLocalCmsMediaUrl(url)) throw infoError(`Слайд ${idx + 1}: загрузите картинку`);
      out.push({ type: 'image', url, alt: String(s.alt || '').replace(/<[^>]*>/g, '').trim().slice(0, LIMITS.alt) });
      continue;
    }
    const source = String(s.html || '');
    if (source.length > LIMITS.html) throw infoError(`Слайд ${idx + 1}: слишком длинный текст`);
    const html = (await sanitizeCmsHtml(source)).trim();
    if (!hasText(html)) throw infoError(`Слайд ${idx + 1} пустой`);
    out.push({ type: 'text', html });
  }
  return out;
}

/** Текст страницы из слайдов: текстовые слайды подряд, картинки — <img>. */
function infoSlidesToHtml(slides) {
  return slides
    .map((s) => (s.type === 'image'
      ? `<p><img src="${escapeHtml(s.url)}" alt="${escapeHtml(s.alt)}"></p>`
      : s.html))
    .join('\n');
}

/** Раздел по id или slug — информационный ли он. */
async function resolveInfoSection(sectionIdOrSlug) {
  if (!sectionIdOrSlug) return null;
  const { getSectionByIdOrSlug } = require('./catalogFiltersService');
  const section = await getSectionByIdOrSlug(sectionIdOrSlug);
  return section && isInfoSection(section.slug) ? section : null;
}

/** Флаг хвоста карусели объявлений: только true сохраняем, иначе ключ убираем. */
function normalizeListingCarouselTailFlag(settings) {
  const next = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {};
  const raw = next[TAIL_FLAG];
  if (raw === true || raw === 'true' || raw === 1 || raw === '1') {
    next[TAIL_FLAG] = true;
  } else {
    delete next[TAIL_FLAG];
  }
  return next;
}

/**
 * Страница информационного раздела: слайды нормализованы, галерея объявления убрана, content собран из слайдов.
 * @param {object} settings — settings из тела запроса
 * @returns {Promise<{settings:object, content:string}>}
 */
async function applyInfoSlides(settings) {
  let next = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {};
  next.info_slides = await normalizeInfoSlides(next.info_slides);
  next = normalizeListingCarouselTailFlag(next);
  delete next.listing_media;
  delete next.compose_mode;
  return { settings: next, content: infoSlidesToHtml(next.info_slides) };
}

function parseSettings(raw) {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Слайды хвоста карусели объявлений: about-карточки с listing_carousel_tail, order_index → id.
 * @param {(row: object) => Promise<object>} decryptPageRow
 * @returns {Promise<Array<{type:'text',html:string}|{type:'image',url:string,alt:string}>>}
 */
async function listListingCarouselTailSlides(decryptPageRow) {
  const db = require('../db');
  const existsRes = await db.getQuery()(
    `SELECT to_regclass('public.admin_pages_simple') AS exists`
  );
  if (!existsRes.rows[0]?.exists) return [];

  const { rows } = await db.getQuery()(
    `SELECT p.*
     FROM admin_pages_simple p
     JOIN catalog_sections s ON s.id = p.catalog_section_id
     WHERE s.slug = ANY($1::text[])
       AND p.visibility = 'public'
       AND p.status = 'published'
       AND COALESCE(p.show_in_blog, FALSE) = TRUE
     ORDER BY COALESCE(p.order_index, 0) ASC, p.id ASC`,
    [INFO_SECTION_SLUGS]
  );

  const out = [];
  for (const row of rows) {
    const page = typeof decryptPageRow === 'function' ? await decryptPageRow(row) : row;
    const settings = parseSettings(page?.settings);
    if (!settings?.[TAIL_FLAG]) continue;
    const slides = Array.isArray(settings.info_slides) ? settings.info_slides : [];
    for (const slide of slides) {
      if (!slide || typeof slide !== 'object') continue;
      if (slide.type === 'image' && slide.url) {
        out.push({
          type: 'image',
          url: String(slide.url),
          alt: String(slide.alt || '').slice(0, LIMITS.alt),
        });
      } else if (slide.type === 'text' && slide.html) {
        out.push({ type: 'text', html: String(slide.html) });
      }
    }
  }
  return out;
}

module.exports = {
  LIMITS,
  TAIL_FLAG,
  normalizeInfoSlides,
  infoSlidesToHtml,
  resolveInfoSection,
  applyInfoSlides,
  normalizeListingCarouselTailFlag,
  listListingCarouselTailSlides,
};
