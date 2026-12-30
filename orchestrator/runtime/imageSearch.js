'use strict';

/**
 * Internet image search for listing research (NOT manufacturer-site crawl).
 * Engines: Yandex Images (primary), Bing Images, Google Images (best-effort).
 */
const { rejectWatermarkUrl } = require('./watermarkFilter');
const { safeFetchText } = require('../../backend/utils/safeHttpFetch');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function decodeMaybe(s) {
  try {
    return decodeURIComponent(String(s || ''));
  } catch {
    return String(s || '');
  }
}

function isLikelyPhotoUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (/yandex\.(ru|net|com)|google\.(com|ru)|gstatic\.com|bing\.com|yahoo\.com/i.test(url)) {
    if (!/\.(jpe?g|png|webp)(\?|$)/i.test(url)) return false;
  }
  if (/logo|favicon|sprite|1x1|pixel|tracking|avatar|icon[_-]?s?\d/i.test(url)) return false;
  // HARD: no stock / watermark hosts
  const wm = rejectWatermarkUrl(url);
  if (!wm.ok) return false;
  return true;
}

function uniqUrls(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const url = item.url || item;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(typeof item === 'string' ? { url: item } : item);
  }
  return out;
}

async function fetchHtml(url) {
  const res = await safeFetchText(url, {
    timeoutMs: 30000,
    maxBytes: 2 * 1024 * 1024,
    maxRedirects: 3,
    validateStatus: (status) => status >= 200 && status < 600,
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    },
  });
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    url: res.url,
    text: res.body,
  };
}

function parseYandex(html) {
  const out = [];
  const reImg = /img_url=([^&"'\s]+)/gi;
  let m;
  while ((m = reImg.exec(html))) {
    const url = decodeMaybe(m[1]);
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'yandex' });
  }
  const reOrig = /origUrl&quot;:&quot;([^&"]+)/gi;
  while ((m = reOrig.exec(html))) {
    const url = decodeMaybe(m[1].replace(/\\u0026/g, '&'));
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'yandex' });
  }
  const reJson = /"url"\s*:\s*"(https?:\\\/\\\/[^"]+\.(?:jpe?g|png|webp)[^"]*)"/gi;
  while ((m = reJson.exec(html))) {
    const url = m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'yandex' });
  }
  return uniqUrls(out);
}

function parseBing(html) {
  const out = [];
  const re = /murl&quot;:&quot;([^&"]+)|"murl"\s*:\s*"([^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = decodeMaybe(m[1] || m[2]);
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'bing' });
  }
  return uniqUrls(out);
}

function parseGoogle(html) {
  const out = [];
  const reOu = /"ou"\s*:\s*"(https?:\\\/\\\/[^"]+)"/gi;
  let m;
  while ((m = reOu.exec(html))) {
    const url = m[1].replace(/\\\//g, '/').replace(/\\u003d/g, '=').replace(/\\u0026/g, '&');
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'google' });
  }
  const reImgurl = /imgurl=(https?[^&]+)/gi;
  while ((m = reImgurl.exec(html))) {
    const url = decodeMaybe(m[1]);
    if (isLikelyPhotoUrl(url)) out.push({ url, engine: 'google' });
  }
  return uniqUrls(out);
}

async function searchYandex(query, { limit = 24 } = {}) {
  const q = encodeURIComponent(query);
  const url = `https://yandex.ru/images/search?text=${q}&itype=jpg`;
  const got = await fetchHtml(url);
  if (!got.ok) return { engine: 'yandex', status: got.status, hits: [] };
  const hits = parseYandex(got.text).slice(0, limit);
  return { engine: 'yandex', status: got.status, hits };
}

async function searchBing(query, { limit = 24 } = {}) {
  const q = encodeURIComponent(query);
  const url = `https://www.bing.com/images/search?q=${q}&form=HDRSC2&first=1`;
  const got = await fetchHtml(url);
  if (!got.ok) return { engine: 'bing', status: got.status, hits: [] };
  const hits = parseBing(got.text).slice(0, limit);
  return { engine: 'bing', status: got.status, hits };
}

async function searchGoogle(query, { limit = 24 } = {}) {
  const q = encodeURIComponent(query);
  const url = `https://www.google.com/search?q=${q}&tbm=isch&hl=ru&safe=off`;
  const got = await fetchHtml(url);
  if (!got.ok) return { engine: 'google', status: got.status, hits: [] };
  const hits = parseGoogle(got.text).slice(0, limit);
  return { engine: 'google', status: got.status, hits };
}

/**
 * @returns {{ query: string, engines: object[], hits: {url,engine}[] }}
 */
async function searchInternetImages(query, { limit = 32, engines = ['yandex', 'bing', 'google'] } = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('empty image search query');

  const per = Math.max(8, Math.ceil(limit / Math.max(1, engines.length)) + 4);
  const engineResults = [];
  const merged = [];

  for (const name of engines) {
    try {
      let r;
      if (name === 'yandex') r = await searchYandex(q, { limit: per });
      else if (name === 'bing') r = await searchBing(q, { limit: per });
      else if (name === 'google') r = await searchGoogle(q, { limit: per });
      else continue;
      engineResults.push({ engine: r.engine, status: r.status, count: r.hits.length });
      merged.push(...r.hits);
    } catch (e) {
      engineResults.push({ engine: name, status: 0, error: e.message, count: 0 });
    }
  }

  // Prefer yandex order, then others; demote obvious stock clipart hosts slightly by sorting later on download size
  const hits = uniqUrls(merged).slice(0, limit);
  return { query: q, engines: engineResults, hits };
}

function buildSearchQuery(brand, model, extra = '') {
  const parts = [brand, model, extra].map((s) => String(s || '').trim()).filter(Boolean);
  return parts.join(' ');
}

module.exports = {
  searchInternetImages,
  searchYandex,
  searchBing,
  searchGoogle,
  buildSearchQuery,
  isLikelyPhotoUrl,
};
