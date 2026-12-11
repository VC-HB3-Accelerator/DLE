/**
 * Цена объявления ленты (settings.listing_price), необязательное текстовое поле.
 */

export function listingPriceFromSettings(settings) {
  if (!settings) return '';
  let s = settings;
  if (typeof s === 'string') {
    try {
      s = JSON.parse(s);
    } catch {
      return '';
    }
  }
  if (!s || typeof s !== 'object') return '';
  const v = s.listing_price;
  if (v == null) return '';
  return String(v).trim();
}

/** «10 000 300,00 р.», «1500000», «1 500 000 ₽» → число; «договорная», «от 1 млн» → null */
export function listingPriceAmount(text) {
  const s = String(text || '')
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(₽|руб\.?|р\.?|rub)$/i, '');
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(`${m[1]}.${m[2] || '0'}`);
  return n > 0 ? n : null;
}

/** Число → «10 000 300,00 р.»; нечисловой текст — как есть */
export function formatListingPrice(text) {
  const raw = String(text || '').trim();
  const n = listingPriceAmount(raw);
  if (n == null) return raw;
  const [int, frac] = n.toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+$)/g, '\u00a0')},${frac}\u00a0р.`;
}

export function listingPriceFromPage(page) {
  if (!page || typeof page !== 'object') return '';
  if (typeof page.listing_price === 'string' && page.listing_price.trim()) {
    return page.listing_price.trim();
  }
  return listingPriceFromSettings(page.settings);
}
