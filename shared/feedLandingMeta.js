/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Заголовок, описание и canonical ленты /obyavleniya с фильтрами.
 * Один и тот же адрес — одна страница. Все адреса ленты закрыты от индексации (noindex).
 * «*» в адресе остаётся: это шаг «все», без него открывается предыдущий шаг.
 */

const LISTINGS_PATH = '/obyavleniya';

/**
 * Минимум объявлений для index (и описания со счётчиком).
 * 3–9 давали soft 404 в GSC (тонкие страницы).
 */
const FEED_LANDING_MIN_LISTINGS = 10;

const SECTION_TITLE = {
  auto: 'Авто',
  special: 'Спецтехника',
  equipment: 'Оборудование',
  about: 'О компании',
};

const CANONICAL_ORDER = [
  'section',
  'Тип',
  'Сделка',
  'Состояние',
  'Наличие',
  'Местоположение',
  'Бренд',
];

const TITLE_KEYS = [
  'Тип',
  'Состояние',
  'Наличие',
  'Сделка',
  'Местоположение',
];

/** Не фильтры ленты: в canonical и в запрос объявлений не входят. */
const DROP_KEYS = new Set(['subscribed', 'cursor', 'limit', 'offset', 'calc']);

function firstValue(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw ?? '').trim();
}

function normalizeQuery(query = {}) {
  const out = {};
  for (const [key, value] of Object.entries(query || {})) {
    if (!key || DROP_KEYS.has(key)) continue;
    const text = firstValue(value);
    if (!text) continue;
    if (key === 'page' && text === '1') continue;
    out[key] = text;
  }
  return out;
}

function val(query, key) {
  return query[key] || '';
}

function buyListShown(query) {
  if (!val(query, 'section') || !val(query, 'Тип') || !val(query, 'Сделка')) return false;
  if (val(query, 'Сделка') === 'Продать') return false;
  if (!val(query, 'Состояние') || !val(query, 'Наличие')) return false;
  return true;
}

/** Список объявлений на экране, а не шаг карусели и не чужая подборка. */
function listShownOf(query) {
  if (val(query, 'owner') || val(query, 'add') || val(query, 'edit') || val(query, 'copy')) return false;
  const section = val(query, 'section');
  if (!section || section === 'about') return false;
  return buyListShown(query);
}

function canonicalSearch(query) {
  const source = normalizeQuery(query);
  const keys = Object.keys(source).sort((a, b) => {
    const ia = CANONICAL_ORDER.indexOf(a);
    const ib = CANONICAL_ORDER.indexOf(b);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.localeCompare(b, 'ru');
  });
  const params = new URLSearchParams();
  for (const key of keys) params.append(key, source[key]);
  const text = params.toString();
  return text ? `?${text}` : '';
}

const CONDITION_WORD = { Новые: 'новые', Новая: 'новые', 'Б/у': 'б/у' };
const DEAL_WORD = { Купить: 'купить', Продать: 'продать' };
const AVAILABILITY_WORD = { 'В наличии': 'в наличии', 'Под заказ': 'под заказ' };

function pluralRu(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** Посадочная по типу техники (авто, спецтехника, оборудование). */
function isTypeLanding(source) {
  const type = val(source, 'Тип');
  return Boolean(type) && type !== '*';
}

/** Заголовок по типу техники: «Тракторы, б/у, в наличии, купить». */
function typeHeadingOf(source) {
  const brand = val(source, 'Бренд');
  const subject = brand && brand !== '*' ? `${val(source, 'Тип')} ${brand}` : val(source, 'Тип');
  const condition = CONDITION_WORD[val(source, 'Состояние')] || '';
  const availability = AVAILABILITY_WORD[val(source, 'Наличие')] || '';
  return [subject, condition, availability, DEAL_WORD[val(source, 'Сделка')] || ''].filter(Boolean).join(', ');
}

function typeDescriptionOf(source, count) {
  const availability = AVAILABILITY_WORD[val(source, 'Наличие')] || '';
  const offers = `${count} ${pluralRu(count, 'предложение', 'предложения', 'предложений')}`;
  const facts = [offers, availability].filter(Boolean).join(', ');
  return `${facts}. Покупка для юрлиц и ИП: заявка онлайн без звонка менеджеру.`;
}

function headingOf(query) {
  const source = normalizeQuery(query);
  if (isTypeLanding(source)) return typeHeadingOf(source);
  const parts = [];
  for (const key of TITLE_KEYS) {
    const value = val(source, key);
    if (!value || value === '*') continue;
    parts.push(value);
  }
  if (!parts.length) {
    const sectionTitle = SECTION_TITLE[val(source, 'section')];
    if (sectionTitle) parts.push(sectionTitle);
  }
  return parts.length ? parts.join(', ') : 'Объявления';
}

/**
 * @param {object} query
 * @param {{ count?: number, listShown?: boolean|null }} [options]
 * listShown=null — решить по адресу. Страница передаёт своё, если список уже на экране.
 */
function feedLandingDocument(query, { count = 0, listShown = null } = {}) {
  const source = normalizeQuery(query);
  const shown = listShown == null ? listShownOf(source) : Boolean(listShown);
  const heading = headingOf(query);
  const bare = heading === 'Объявления';
  const typeDescription = shown && count >= FEED_LANDING_MIN_LISTINGS && isTypeLanding(source);
  let description = bare ? 'Маркетплейс для бизнеса — B2-B4.COM' : `${heading}. Объявления на B2-B4.`;
  if (typeDescription) description = typeDescriptionOf(source, count);
  return {
    heading,
    title: bare ? 'Объявления | B2-B4' : `${heading} | B2-B4`,
    description,
    canonicalPath: `${LISTINGS_PATH}${canonicalSearch(query)}`,
    robots: 'noindex, follow',
  };
}

module.exports = {
  feedLandingDocument,
};
