/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * search.pages: SearXNG (SEARXNG_URL), без него или при пустом ответе — разбор
 * нескольких текстовых выдач; + опционально база знаний
 * (только таблица-источник, с сессией). Не публичный /api/rag/answer.
 */

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// Fallback HTML-разбор (если SearXNG пуст). Bing снят; Yandex/Google с VDS часто капча/deny.
const ENGINES = ['yandex', 'google'];
const PER_ENGINE = 5;
const SEARXNG_LIMIT = 8;
const SEARXNG_TIMEOUT_MS = 20000;
// Живые движки с VDS (см. searxng/settings.yml). Brave блокирует частые запросы — остальные страхуют.
const SEARXNG_ENGINES = process.env.SEARXNG_ENGINES || 'brave,google cse,duckduckgo';
// Пауза между запросами к SearXNG: без неё движки отвечают «too many requests» на массовом прогоне.
const SEARXNG_MIN_INTERVAL_MS = Number(process.env.SEARXNG_MIN_INTERVAL_MS ?? 1500);
let searxngQueue = Promise.resolve();
let searxngLastAt = 0;
const { safeFetchText } = require('../utils/safeHttpFetch');

const BLOCKED_PAGE = /showcaptcha|checkcaptcha|smartcaptcha|captcha-page|\/sorry\/index|unusual traffic|enable-javascript|are you a robot|вы не робот|запросы отправляли вы/i;
const JUNK_HOST = /(^|\.)(yandex\.[a-z.]+|ya\.ru|yastatic\.net|google\.[a-z.]+|gstatic\.com|googleusercontent\.com|bing\.com|bing\.net|microsoft\.com|msn\.com)$/i;

/** Капча или «включите JavaScript» вместо выдачи — ссылки с такой страницы не источники. */
function isBlockedPage(html) {
  return BLOCKED_PAGE.test(String(html || ''));
}

function isJunkUrl(url) {
  try {
    return JUNK_HOST.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

function paceSearxng() {
  const turn = searxngQueue.then(async () => {
    const wait = searxngLastAt + SEARXNG_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    searxngLastAt = Date.now();
  });
  searxngQueue = turn.catch(() => {});
  return turn;
}

async function searxngSearch(base, query, fetchImpl = fetch) {
  await paceSearxng();
  const url = new URL('/search', base);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('language', 'ru-RU');
  url.searchParams.set('safesearch', '1');
  url.searchParams.set('engines', SEARXNG_ENGINES);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEARXNG_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
    const data = await res.json();
    return (data.results || [])
      .filter((item) => item && item.url)
      .slice(0, SEARXNG_LIMIT)
      .map((item) => ({
        system: (item.engines || [item.engine]).filter(Boolean).join(',') || 'searxng',
        url: item.url,
        title: String(item.title || '').slice(0, 300),
        snippet: String(item.content || '').slice(0, 600),
        fetched_at: new Date().toISOString(),
      }));
  } finally {
    clearTimeout(timer);
  }
}

function searxngBase(hooks = {}) {
  if (hooks.searxngUrl !== undefined) return hooks.searxngUrl;
  if (process.env.NODE_TEST_CONTEXT) return '';
  return process.env.SEARXNG_URL || '';
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeMaybe(s) {
  try {
    return decodeURIComponent(String(s || ''));
  } catch {
    return String(s || '');
  }
}

function cleanUrl(raw) {
  const url = decodeMaybe(String(raw || '').replace(/&amp;/g, '&'));
  if (!/^https?:\/\//i.test(url)) return '';
  if (/yandex\.(ru|com)|google\.(com|ru)|bing\.com|microsoft\.com|gstatic\.com/i.test(url)
    && !/\/url\?/.test(url)) {
    if (/search\?|images\/search|webhp/i.test(url)) return '';
  }
  const google = url.match(/[?&]q=(https?[^&]+)/);
  if (google) return decodeMaybe(google[1]);
  return url.split('&')[0];
}

function parseYandexWeb(html) {
  const out = [];
  const re = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const seen = new Set();
  while ((match = re.exec(html)) && out.length < PER_ENGINE) {
    const url = cleanUrl(match[1]);
    const title = stripTags(match[2]);
    if (!url || !title || title.length < 4 || seen.has(url)) continue;
    if (isJunkUrl(url)) continue;
    seen.add(url);
    out.push({ system: 'yandex', url, title, snippet: '' });
  }
  return out;
}

function parseBingWeb(html) {
  const out = [];
  const re = /<li class="b_algo"[\s\S]*?<h2>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<p[^>]*>([\s\S]*?)<\/p>)?/gi;
  let match;
  while ((match = re.exec(html)) && out.length < PER_ENGINE) {
    const url = cleanUrl(match[1]);
    const title = stripTags(match[2]);
    if (!url || !title || isJunkUrl(url)) continue;
    out.push({ system: 'bing', url, title, snippet: stripTags(match[3] || '') });
  }
  return out;
}

function parseGoogleWeb(html) {
  const out = [];
  const re = /<a[^>]+href="(\/url\?q=https?[^"]+|https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const seen = new Set();
  while ((match = re.exec(html)) && out.length < PER_ENGINE) {
    const url = cleanUrl(match[1]);
    const title = stripTags(match[2]);
    if (!url || !title || title.length < 4 || seen.has(url)) continue;
    if (isJunkUrl(url)) continue;
    seen.add(url);
    out.push({ system: 'google', url, title, snippet: '' });
  }
  return out;
}

const PARSERS = {
  yandex: parseYandexWeb,
  bing: parseBingWeb,
  google: parseGoogleWeb,
};

function searchUrl(engine, query) {
  const q = encodeURIComponent(query);
  if (engine === 'yandex') return `https://yandex.ru/search/?text=${q}`;
  if (engine === 'bing') return `https://www.bing.com/search?q=${q}`;
  return `https://www.google.com/search?q=${q}&hl=ru`;
}

async function defaultFetchHtml(url) {
  const res = await safeFetchText(url, {
    timeoutMs: 8000,
    maxBytes: 2 * 1024 * 1024,
    maxRedirects: 3,
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    },
  });
  return { ok: true, status: res.status, text: res.body };
}

function findConflicts(sources) {
  const years = new Map();
  const prices = new Map();
  for (const src of sources || []) {
    const text = `${src.title || ''} ${src.snippet || ''}`;
    for (const year of text.match(/\b(?:19|20)\d{2}\b/g) || []) {
      if (!years.has(year)) years.set(year, []);
      years.get(year).push(src);
    }
    for (const price of text.match(/\b\d[\d\s]{2,}\s?(?:₽|руб|usd|\$)\b/gi) || []) {
      const key = price.replace(/\s+/g, '');
      if (!prices.has(key)) prices.set(key, []);
      prices.get(key).push(src);
    }
  }
  const questions = [];
  if (years.size >= 2) {
    const keys = [...years.keys()];
    const text = `Источники расходятся по году: ${keys.join(' и ')}. Какой верный?`;
    questions.push({
      id: 'conflict_year',
      field: 'sources',
      text,
      prompt: text,
      options: keys.map((year) => ({ id: year, label: year })),
    });
  }
  if (prices.size >= 2) {
    const keys = [...prices.keys()].slice(0, 3);
    const text = `Источники расходятся по цене: ${keys.join(' и ')}. Какая верная?`;
    questions.push({
      id: 'conflict_price',
      field: 'sources',
      text,
      prompt: text,
      options: keys.map((price) => ({ id: price, label: price })),
    });
  }
  return questions;
}

function stamp(system, hit, fetchedAt) {
  return {
    system,
    url: hit.url || null,
    title: hit.title || '',
    snippet: hit.snippet || '',
    fetched_at: fetchedAt,
  };
}

async function searchKnowledge({ query, tableId, ownerUserId, hooks = {} }) {
  if (!tableId) return [];
  const allowed = hooks.isRagSource
    ? await hooks.isRagSource(tableId)
    : await require('./aiAssistantRulesMirrorService').isRagSourceTable(tableId);
  if (!allowed) return [];
  if (hooks.knowledge) {
    const rows = await hooks.knowledge({ query, tableId, ownerUserId });
    return Array.isArray(rows) ? rows : [];
  }
  const rag = require('./ragService');
  const ans = await rag.ragAnswer({
    tableId: Number(tableId),
    userQuestion: String(query || ''),
    userId: ownerUserId || null,
  });
  const text = String(ans?.answer || '').trim();
  if (!text) return [];
  return [{
    system: 'knowledge',
    url: null,
    title: 'База знаний',
    snippet: text.slice(0, 1200),
    fetched_at: new Date().toISOString(),
  }];
}

async function searchPages({
  query,
  tableId = null,
  ownerUserId = null,
  fetchHtml = defaultFetchHtml,
  engines = ENGINES,
  hooks = {},
} = {}) {
  const {
    refineSources,
    needsOfficialRetry,
    officialSiteQuery,
    MAX_SOURCES,
  } = require('./orchSearchRefine');

  const q = String(query || '').trim();
  if (!q) {
    return {
      query: '',
      sources: [],
      questions: [{ id: 'query', field: 'query', text: 'Что искать?', prompt: 'Что искать?' }],
    };
  }
  const fetchedAt = new Date().toISOString();
  let collected = [];
  let engine = 'scrape';
  const base = searxngBase(hooks);
  if (base) {
    try {
      collected = await searxngSearch(base, q, hooks.fetch || fetch);
      if (collected.length) engine = 'searxng';
    } catch {
      collected = [];
    }
  }
  // HTML-scrape только если SearXNG вообще не сконфигурирован (не как fallback при пустой выдаче).
  const searxConfigured = Boolean(process.env.SEARXNG_URL) || hooks.searxngUrl !== undefined;
  if (!collected.length && !searxConfigured) {
    await Promise.all(engines.map(async (system) => {
      const parser = PARSERS[system];
      if (!parser) return;
      try {
        const got = await fetchHtml(searchUrl(system, q), { engine: system });
        const html = got?.text || '';
        if (got?.ok === false || isBlockedPage(html)) return;
        const hits = parser(html);
        hits.forEach((hit) => collected.push(stamp(system, hit, fetchedAt)));
      } catch {
        /* одна система молчит — остальные остаются */
      }
    }));
  }
  const seen = new Set();
  let sources = [];
  for (const src of collected) {
    const key = src.url || `${src.system}:${src.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(src);
  }

  const hints = {
    company_name: hooks.company_name || hooks.companyName || '',
    inn: hooks.inn || '',
    email: hooks.email || '',
  };
  let preferred_domains = [];
  let refineMeta = { winner: null, ambiguous: false, candidates: [], questions: [] };
  if (!hooks.skipSearchRefine) {
    let refined = refineSources(sources, { max: MAX_SOURCES, hints });
    if (base && needsOfficialRetry(q, refined.live_domains, hints)) {
      try {
        const extra = await searxngSearch(base, officialSiteQuery(q), hooks.fetch || fetch);
        if (extra.length) {
          refined = refineSources([...sources, ...extra], { max: MAX_SOURCES, hints });
          engine = 'searxng';
        }
      } catch {
        /* один retry */
      }
    }
    sources = refined.sources;
    preferred_domains = refined.preferred_domains;
    refineMeta = {
      winner: refined.winner,
      ambiguous: refined.ambiguous,
      candidates: refined.candidates,
      questions: refined.questions,
    };
  }

  try {
    const knowledge = await searchKnowledge({ query: q, tableId, ownerUserId, hooks });
    knowledge.forEach((row) => {
      sources.push({
        system: row.system || 'knowledge',
        url: row.url || null,
        title: row.title || 'База знаний',
        snippet: row.snippet || '',
        fetched_at: row.fetched_at || fetchedAt,
      });
    });
  } catch {
    /* база знаний не обязательна */
  }
  const questions = [
    ...(refineMeta.questions || []),
    ...findConflicts(sources),
  ];
  if (!sources.length && searxConfigured) {
    questions.push({
      id: 'search_empty',
      field: 'query',
      text: 'Поиск ничего не нашёл. Уточните запрос или укажите сайт вручную.',
      prompt: 'Уточните запрос или сайт',
    });
  }
  return {
    query: q,
    engine,
    sources,
    preferred_domains,
    winner: refineMeta.winner,
    ambiguous: refineMeta.ambiguous,
    candidates: refineMeta.candidates,
    questions,
  };
}

module.exports = {
  ENGINES,
  isBlockedPage,
  isJunkUrl,
  searxngSearch,
  parseYandexWeb,
  parseBingWeb,
  parseGoogleWeb,
  findConflicts,
  searchPages,
  searchKnowledge,
  cleanUrl,
};
