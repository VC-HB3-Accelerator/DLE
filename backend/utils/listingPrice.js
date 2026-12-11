/**
 * Цена объявления ленты: колонка admin_pages_simple.listing_price (не JSON settings).
 */

const MAX_LEN = 120;

function normalizeListingPrice(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  return s.length > MAX_LEN ? s.slice(0, MAX_LEN) : s;
}

function stripListingPriceFromSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
  if (!Object.prototype.hasOwnProperty.call(settings, 'listing_price')) return settings;
  const next = { ...settings };
  delete next.listing_price;
  return next;
}

/** Тело POST/PATCH: явное listing_price или legacy в settings. */
function resolveListingPriceInput(bodyRaw, settingsValue) {
  if (bodyRaw && Object.prototype.hasOwnProperty.call(bodyRaw, 'listing_price')) {
    return normalizeListingPrice(bodyRaw.listing_price);
  }
  if (settingsValue && typeof settingsValue === 'object' && !Array.isArray(settingsValue)) {
    if (Object.prototype.hasOwnProperty.call(settingsValue, 'listing_price')) {
      return normalizeListingPrice(settingsValue.listing_price);
    }
  }
  return undefined;
}

function listingPriceForPublicRow(row, pageSettings) {
  const col = normalizeListingPrice(row?.listing_price);
  if (col) return col;
  const { listingPriceFromSettings } = require('./blogCoverUtils');
  return listingPriceFromSettings(pageSettings);
}

/** Как frontend/src/utils/listingPrice.js: «10 000 300,00 р.», «1 500 000 ₽» → число; «договорная» → null */
function listingPriceAmount(text) {
  const s = String(text || '')
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(₽|руб\.?|р\.?|rub)$/i, '');
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(`${m[1]}.${m[2] || '0'}`);
  return n > 0 ? n : null;
}

/** Число → «10 000 300,00 р.»; нечисловой текст — как есть */
function formatListingPrice(text) {
  const raw = String(text || '').trim();
  const n = listingPriceAmount(raw);
  if (n == null) return raw;
  const [int, frac] = n.toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+$)/g, '\u00a0')},${frac}\u00a0р.`;
}

module.exports = {
  MAX_LEN,
  normalizeListingPrice,
  stripListingPriceFromSettings,
  resolveListingPriceInput,
  listingPriceForPublicRow,
  listingPriceAmount,
  formatListingPrice,
};
