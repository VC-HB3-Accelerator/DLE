/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Limited same-site crawl: homepage + scored internal pages (max N).
 * www/apex/info/lp treated as one site; sitemap + seed paths; PDF реквизитов; retry 403/429.
 */

const { safeFetchText, safeFetchBuffer, assertSafeUrl } = require('../utils/safeHttpFetch');
const { extractPageContent } = require('../utils/htmlToText');
const { extractContactChannels } = require('../utils/extractContactChannels');
const { extractPdfText } = require('./orchFileParse');

/** Реквизиты / политики / согласия (часто ИНН и юр. название) — добавляются к любому списку из настроек. */
const LEGAL_ALLOW = [
  'privacy', 'policy', 'consent', 'personal-data', 'pdn', 'rekvizit', 'requisites',
  'legal', 'oferta', 'terms', 'реквизиты', 'политика', 'согласие', 'оферта',
  'politik', 'konfiden', 'personaln', 'soglas',
];

const DEFAULT_ALLOW = [
  'about', 'company', 'team', 'product', 'products', 'service', 'services',
  'pricing', 'contact', 'contacts', 'о-нас', 'компания', 'команда', 'продукт',
  'услуги', 'контакты',
  ...LEGAL_ALLOW,
];

/** Страница-оболочка SPA / soft-404: короче этого текста или копия уже взятой страницы. */
const MIN_PAGE_TEXT = 80;

const DEFAULT_DENY = [
  'login', 'signin', 'signup', 'cart', 'checkout', 'wp-admin', 'admin',
  'cdn', 'tag', 'page', 'account', 'auth'
];

const BLOG_KEYWORDS = ['blog', 'news', 'новост', 'блог', 'стат'];

const SITE_PREFIXES = /^(www|info|lp|m|contact|contacts)\./i;

const SEED_PATHS = [
  '/contacts',
  '/kontakty',
  '/contact',
  '/rekvizity',
  '/requisites',
  '/about',
];

/** Seed-путь пропускается, если на странице уже есть ссылка с той же основой. */
const SEED_STEMS = [
  ['/contacts', /contact|kontakt|контакт/],
  ['/kontakty', /contact|kontakt|контакт/],
  ['/contact', /contact|kontakt|контакт/],
  ['/rekvizity', /rekvizit|requisite|реквизит/],
  ['/requisites', /rekvizit|requisite|реквизит/],
  ['/about', /about|o-kompanii|o-nas|company|о-компании|о-нас/],
];
const NON_HTML_EXT = /\.(jpe?g|png|gif|webp|svg|ico|bmp|tiff?|css|js|json|zip|rar|7z|gz|docx?|xlsx?|pptx?|mp3|mp4|avi|mov|webm|woff2?|ttf|eot)$/i;
const BROKEN_URL = /%3c|%3e|%7b|%7d|[<>{}]/i;

const PDF_HINT = /rekvizit|requisite|реквизит|offerta|оферта|policy|политик|consent|согласи/i;
const SITEMAP_URL_LIMIT = 30;
const MAX_PDFS = 2;
const RETRY_DELAY_MS = 800;

function parseKeywordList(value, fallback) {
  if (Array.isArray(value) && value.length) {
    return value.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split(/[,;\n]+/).map((v) => v.trim().toLowerCase()).filter(Boolean);
  }
  return [...fallback];
}

function hostKey(hostname) {
  return String(hostname || '').toLowerCase().replace(SITE_PREFIXES, '');
}

function sameOrigin(a, b) {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return ua.protocol === ub.protocol && ua.hostname === ub.hostname;
  } catch {
    return false;
  }
}

/** Same protocol + site root ignoring www/info/lp/m/contact(s). */
function sameSite(a, b) {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return ua.protocol === ub.protocol && hostKey(ua.hostname) === hostKey(ub.hostname);
  } catch {
    return false;
  }
}

/** Путь + раскодированный query: ключевые слова бывают в `?section=политика…`. */
function normalizePath(url) {
  try {
    const u = new URL(url);
    let search = u.search;
    try {
      search = decodeURIComponent(search.replace(/\+/g, ' '));
    } catch {
      /* битый %-код — как есть */
    }
    return `${u.pathname}${search}`.toLowerCase();
  } catch {
    return '';
  }
}

function scorePath(pathname, allowKeywords, denyKeywords) {
  const path = String(pathname || '').toLowerCase();
  if (!path || path === '/') return 100; // homepage
  const pathOnly = path.split('?')[0];
  if (NON_HTML_EXT.test(pathOnly) || BROKEN_URL.test(path)) return -1;

  for (const deny of denyKeywords) {
    if (deny && path.includes(deny)) return -1;
  }

  let score = 0;
  for (const allow of allowKeywords) {
    if (allow && path.includes(allow)) score += 50;
  }
  for (const blog of BLOG_KEYWORDS) {
    if (path.includes(blog)) score += 15;
  }

  // Prefer short clean paths
  if (pathOnly.split('/').filter(Boolean).length <= 2) score += 5;
  return score;
}

function isBlogPath(pathname) {
  const path = String(pathname || '').toLowerCase();
  return BLOG_KEYWORDS.some((k) => path.includes(k));
}

function originRoot(url) {
  const u = new URL(url);
  return `${u.protocol}//${u.host}/`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableFetchError(error) {
  const msg = String(error?.message || error || '');
  return /HTTP 403|HTTP 429|Fetch timeout|ECONNRESET|ETIMEDOUT|socket hang up/i.test(msg);
}

const TLS_CERT_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function isTlsCertError(error) {
  if (TLS_CERT_CODES.has(String(error?.code || ''))) return true;
  const msg = String(error?.message || error || '');
  return /certificate|self[- ]signed|altnames|unable to verify/i.test(msg);
}

/** Битый сертификат — сайт живой: читаем текст без проверки сертификата. */
async function fetchWithRetry(fetchFn, url, options) {
  try {
    return await fetchFn(url, options);
  } catch (error) {
    if (isTlsCertError(error)) {
      return fetchFn(url, { ...options, insecureTls: true });
    }
    if (!isRetryableFetchError(error)) throw error;
    await sleep(RETRY_DELAY_MS);
    return fetchFn(url, options);
  }
}

async function fetchTextWithRetry(url, options) {
  return fetchWithRetry(safeFetchText, url, options);
}

async function fetchBufferWithRetry(url, options) {
  return fetchWithRetry(safeFetchBuffer, url, options);
}

function parseSitemapLocs(xml) {
  const locs = [];
  const re = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let match;
  while ((match = re.exec(String(xml || ''))) && locs.length < SITEMAP_URL_LIMIT * 2) {
    const raw = String(match[1] || '').trim();
    if (raw) locs.push(raw);
  }
  return locs;
}

function enqueueUrl(queue, seen, url, allowKeywords, denyKeywords) {
  if (!url || seen.has(url) || queue.includes(url)) return;
  const score = scorePath(normalizePath(url), allowKeywords, denyKeywords);
  if (score < 0) return;
  queue.push(url);
}

function pushSeedPaths(queue, seen, root, allowKeywords, denyKeywords) {
  let base;
  try {
    base = new URL(root);
  } catch {
    return;
  }
  const known = [...queue, ...seen].map((u) => normalizePath(u));
  for (const path of SEED_PATHS) {
    const stem = SEED_STEMS.find(([p]) => p === path)?.[1];
    if (stem && known.some((p) => stem.test(p))) continue;
    const u = new URL(path, base);
    u.hash = '';
    enqueueUrl(queue, seen, u.toString(), allowKeywords, denyKeywords);
  }
}

async function seedFromSitemap(queue, seen, root, allowKeywords, denyKeywords, fetchOpts) {
  const candidates = ['/sitemap.xml', '/sitemap_index.xml'];
  let base;
  try {
    base = new URL(root);
  } catch {
    return;
  }
  const collected = [];
  for (const path of candidates) {
    const sitemapUrl = new URL(path, base).toString();
    try {
      const fetched = await fetchTextWithRetry(sitemapUrl, {
        ...fetchOpts,
        allowedContentTypes: ['text/', 'application/xml', 'application/xhtml+xml'],
      });
      if (!sameSite(root, fetched.url)) continue;
      for (const loc of parseSitemapLocs(fetched.body)) {
        if (!sameSite(root, loc)) continue;
        // nested sitemap index → take child locs only if html/pdf-ish paths later scored
        if (/\.xml($|\?)/i.test(loc) && !/sitemap/i.test(loc)) continue;
        if (/\.xml($|\?)/i.test(loc)) {
          try {
            const nested = await fetchTextWithRetry(loc, {
              ...fetchOpts,
              allowedContentTypes: ['text/', 'application/xml', 'application/xhtml+xml'],
            });
            for (const nestedLoc of parseSitemapLocs(nested.body)) {
              if (sameSite(root, nestedLoc)) collected.push(nestedLoc);
            }
          } catch {
            /* вложенный sitemap молчит */
          }
          continue;
        }
        collected.push(loc);
      }
    } catch {
      /* sitemap необязателен */
    }
  }
  const ranked = collected
    .map((url) => {
      try {
        const u = new URL(url);
        u.hash = '';
        return {
          url: u.toString(),
          score: scorePath(u.pathname, allowKeywords, denyKeywords),
        };
      } catch {
        return null;
      }
    })
    .filter((item) => item && item.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, SITEMAP_URL_LIMIT);

  for (const item of ranked) {
    enqueueUrl(queue, seen, item.url, allowKeywords, denyKeywords);
  }
}

function isUsefulPdfLink(url, anchorText = '') {
  const path = normalizePath(url);
  if (!/\.pdf$/i.test(path) && !/\.pdf(\?|$)/i.test(url)) return false;
  return PDF_HINT.test(path) || PDF_HINT.test(String(anchorText || ''));
}

/**
 * @param {string} startUrl
 * @param {object} options
 */
async function crawlSite(startUrl, options = {}) {
  const maxPages = Math.min(20, Math.max(1, Number(options.maxPages) || 5));
  const maxBlogPages = Math.min(5, Math.max(0, Number(options.maxBlogPages) || 1));
  const allowKeywords = [...new Set([
    ...parseKeywordList(options.allowPathKeywords, DEFAULT_ALLOW),
    ...LEGAL_ALLOW,
  ])];
  const denyKeywords = parseKeywordList(options.denyPathKeywords, DEFAULT_DENY);
  const fetchTimeoutMs = Number(options.fetchTimeoutMs) > 0 ? Number(options.fetchTimeoutMs) : 10000;
  const maxBodyBytes = Number(options.maxBodyBytes) > 0 ? Number(options.maxBodyBytes) : 512 * 1024;
  const maxEmails = Math.min(40, Math.max(1, Number(options.maxEmails) || 10));
  const maxPhones = Math.min(40, Math.max(1, Number(options.maxPhones) || 10));
  const fetchOpts = {
    timeoutMs: fetchTimeoutMs,
    maxBytes: maxBodyBytes,
    maxRedirects: 3,
  };

  let effectiveRoot = assertSafeUrl(startUrl).toString();
  const queue = [effectiveRoot];
  const seen = new Set();
  const pages = [];
  let blogCount = 0;
  let pdfCount = 0;
  let seededExtra = false;
  const errors = [];
  const emailSet = new Set();
  const phoneSet = new Set();
  const pdfQueue = [];
  const takenTexts = new Set();

  while (queue.length && pages.length < maxPages) {
    const next = queue.shift();
    if (!next || seen.has(next)) continue;
    seen.add(next);

    if (!sameSite(effectiveRoot, next)) continue;

    const path = normalizePath(next);
    const score = scorePath(path, allowKeywords, denyKeywords);
    if (score < 0 && next !== effectiveRoot) continue;

    const blog = isBlogPath(path);
    if (blog && next !== effectiveRoot && blogCount >= maxBlogPages) continue;

    try {
      const fetched = await fetchTextWithRetry(next, fetchOpts);

      if (!sameSite(effectiveRoot, fetched.url)) {
        errors.push({ url: next, error: `redirect_left_site → ${fetched.url}` });
        continue;
      }

      // apex ↔ www / info / lp: re-anchor crawl to final origin
      if (!sameOrigin(effectiveRoot, fetched.url)) {
        effectiveRoot = originRoot(fetched.url);
      }

      const content = extractPageContent(fetched.body, fetched.url);
      const pageText = String(content.text || '').trim();
      if (pages.length > 0 && (pageText.length < MIN_PAGE_TEXT || takenTexts.has(pageText))) continue;
      takenTexts.add(pageText);
      const channels = extractContactChannels(fetched.body, content.text, {
        maxEmails,
        maxPhones,
      });
      for (const email of channels.emails) emailSet.add(email);
      for (const phone of channels.phones) phoneSet.add(phone);

      pages.push({
        url: content.url,
        title: content.title,
        description: content.description,
        text: content.text.slice(0, 12000),
        score: next === effectiveRoot || path === '/' ? 100 : score,
        isBlog: blog,
        isPdf: false,
      });
      if (blog && path !== '/') blogCount += 1;

      const candidates = (content.links || [])
        .filter((link) => sameSite(effectiveRoot, link))
        .map((link) => {
          try {
            const u = new URL(link);
            u.hash = '';
            return u.toString();
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      for (const link of candidates) {
        if (isUsefulPdfLink(link)) {
          if (pdfCount + pdfQueue.length < MAX_PDFS && !seen.has(link) && !pdfQueue.includes(link)) {
            pdfQueue.push(link);
          }
          continue;
        }
        const itemScore = scorePath(normalizePath(link), allowKeywords, denyKeywords);
        if (itemScore < 0) continue;
        if (seen.has(link) || queue.includes(link)) continue;
        if (isBlogPath(normalizePath(link)) && blogCount >= maxBlogPages) continue;
        if (itemScore < 15 && pages.length > 0) continue;
        queue.push(link);
      }

      if (!seededExtra) {
        seededExtra = true;
        enqueueUrl(queue, seen, originRoot(fetched.url), allowKeywords, denyKeywords);
        await seedFromSitemap(queue, seen, effectiveRoot, allowKeywords, denyKeywords, fetchOpts);
        pushSeedPaths(queue, seen, effectiveRoot, allowKeywords, denyKeywords);
      }

      queue.sort((a, b) => {
        const sa = scorePath(normalizePath(a), allowKeywords, denyKeywords);
        const sb = scorePath(normalizePath(b), allowKeywords, denyKeywords);
        return sb - sa;
      });
    } catch (error) {
      errors.push({ url: next, error: error.message || String(error) });
    }
  }

  while (pdfQueue.length && pdfCount < MAX_PDFS && pages.length < maxPages) {
    const pdfUrl = pdfQueue.shift();
    if (!pdfUrl || seen.has(pdfUrl)) continue;
    seen.add(pdfUrl);
    if (!sameSite(effectiveRoot, pdfUrl)) continue;
    try {
      const fetched = await fetchBufferWithRetry(pdfUrl, {
        ...fetchOpts,
        allowedContentTypes: ['application/pdf', 'application/octet-stream'],
        truncate: true,
      });
      if (!sameSite(effectiveRoot, fetched.url)) {
        errors.push({ url: pdfUrl, error: `pdf_redirect_left_site → ${fetched.url}` });
        continue;
      }
      const text = extractPdfText(fetched.body).slice(0, 12000);
      if (!text) {
        errors.push({ url: pdfUrl, error: 'pdf_empty_text' });
        continue;
      }
      const channels = extractContactChannels('', text, { maxEmails, maxPhones });
      for (const email of channels.emails) emailSet.add(email);
      for (const phone of channels.phones) phoneSet.add(phone);
      pages.push({
        url: fetched.url,
        title: 'PDF',
        description: '',
        text,
        score: 60,
        isBlog: false,
        isPdf: true,
      });
      pdfCount += 1;
    } catch (error) {
      errors.push({ url: pdfUrl, error: error.message || String(error) });
    }
  }

  pages.sort((a, b) => b.score - a.score);

  const combinedText = pages.map((p) => {
    const parts = [
      `URL: ${p.url}`,
      p.title ? `TITLE: ${p.title}` : '',
      p.description ? `DESCRIPTION: ${p.description}` : '',
      p.text
    ].filter(Boolean);
    return parts.join('\n');
  }).join('\n\n-----\n\n');

  return {
    startUrl: effectiveRoot,
    pages,
    pageCount: pages.length,
    combinedText: combinedText.slice(0, 40000),
    emails: [...emailSet].slice(0, maxEmails),
    phones: [...phoneSet].slice(0, maxPhones),
    errors
  };
}

module.exports = {
  crawlSite,
  scorePath,
  parseKeywordList,
  sameSite,
  sameOrigin,
  hostKey,
  isUsefulPdfLink,
  parseSitemapLocs,
  DEFAULT_ALLOW,
  DEFAULT_DENY
};
