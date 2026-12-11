/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Постобработка и кэш выдачи search_web / search.pages:
 * soft-штраф агрегаторов, кластер по домену, скоринг по имени/ИНН/email,
 * шаблон «официальный сайт» только для company-запросов, TTL-кэш.
 */

const crypto = require('crypto');

const CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const CACHE_MAX = 200;
const MAX_SOURCES = 8;
const MIN_LIVE_DOMAINS = 3;
const TIE_MARGIN = 12;

const JUNK_HOST = /(^|\.)(yandex\.[a-z.]+|ya\.ru|yastatic\.net|google\.[a-z.]+|gstatic\.com|googleusercontent\.com|bing\.com|bing\.net|microsoft\.com|msn\.com)$/i;

const AGGREGATOR_HOST = /(^|\.)(avito\.ru|youla\.ru|hh\.ru|superjob\.ru|zarplata\.ru|2gis\.(ru|com)|flamp\.ru|yell\.ru|zoon\.ru|tripadvisor\.[a-z.]+|booking\.com|cian\.ru|domclick\.ru|auto\.ru|drom\.ru|av\.by)$/i;

const LOW_PRIORITY_HOST = /(^|\.)(wikipedia\.org|wikidata\.org|spark-interfax\.ru|list-org\.com|rusprofile\.ru|sbis\.ru|checko\.ru|kontur\.ru|egrul\.[a-z.]+)$/i;

// \b в JS не работает с кириллицей — границы через класс букв/цифр.
const ALREADY_TEMPLATED = /site:|официальн[а-яё]*\s+сайт|(^|[^а-яёa-z0-9])инн([^а-яёa-z0-9]|$)|(?<!\d)\d{10}(\d{2})?(?!\d)/i;

const COMPANY_MARK = /(^|[^а-яёa-z0-9])(ооо|оао|зао|пао|нко|ао|ип)([^а-яёa-z0-9]|$)|компани|фирм|организаци|official\s+site|официальн/i;

const cache = new Map();

function hostKey(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function pathLen(url) {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).length;
  } catch {
    return 99;
  }
}

function isJunkHost(url) {
  try {
    return JUNK_HOST.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

function isAggregator(url) {
  const host = hostKey(url);
  return Boolean(host && AGGREGATOR_HOST.test(host));
}

function isLowPriority(url) {
  const host = hostKey(url);
  return Boolean(host && LOW_PRIORITY_HOST.test(host));
}

function companyTokens(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['"`«»]/g, ' ')
    .replace(/\b(ооо|оао|ао|зао|пао|ип|нко|ltd|llc|inc|gmbh|co|company)\b/gi, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
}

function emailDomain(email) {
  const m = String(email || '').trim().toLowerCase().match(/^[^@\s]+@([^@\s]+)$/);
  if (!m) return '';
  return m[1].replace(/^www\./, '');
}

function normalizeHints(hints = {}) {
  return {
    company_name: String(hints.company_name || hints.name || '').trim(),
    inn: String(hints.inn || '').replace(/\D/g, ''),
    email: String(hints.email || '').trim().toLowerCase(),
  };
}

function hasHints(hints) {
  const h = normalizeHints(hints);
  return Boolean(h.company_name || h.inn || h.email);
}

function isCompanyQuery(query, hints = {}) {
  if (hasHints(hints)) return true;
  const q = String(query || '').trim();
  if (!q) return false;
  if (COMPANY_MARK.test(q)) return true;
  if (/(?<!\d)\d{10}(\d{2})?(?!\d)/.test(q.replace(/\s/g, ''))) return true;
  return false;
}

function sourceScore(src, hints = {}) {
  const h = normalizeHints(hints);
  const title = `${src.title || ''} ${src.snippet || ''}`;
  const host = hostKey(src.url);
  let score = 50;

  if (isAggregator(src.url)) score -= 55;
  else if (isLowPriority(src.url)) score -= 35;

  if (/официал/i.test(title)) score += 20;
  if (/официальн\w*\s+сайт/i.test(title)) score += 12;
  score -= Math.min(20, pathLen(src.url) * 4);

  if (h.inn && (title.includes(h.inn) || String(src.url || '').includes(h.inn))) {
    score += 40;
  }

  const tokens = companyTokens(h.company_name);
  if (tokens.length) {
    const hay = `${title} ${host}`.toLowerCase();
    const hits = tokens.filter((t) => hay.includes(t));
    score += Math.min(35, hits.length * 12);
    if (hits.length === 0) score -= 15;
  }

  const mailHost = emailDomain(h.email);
  if (mailHost && host) {
    if (host === mailHost || host.endsWith(`.${mailHost}`) || mailHost.endsWith(`.${host}`)) {
      score += 45;
    }
  }

  return score;
}

/**
 * Junk всегда вне; агрегаторы — soft (штраф), в preferred не попадают,
 * но если живых доменов нет — один агрегатор как зацепка в хвосте.
 * knowledge (url=null) в конце.
 */
function refineSources(sources, { max = MAX_SOURCES, hints = {}, askOnTie = false } = {}) {
  const knowledge = [];
  const byHost = new Map();
  const hintObj = normalizeHints(hints);
  const tieAsk = askOnTie || hasHints(hintObj);

  for (const src of sources || []) {
    if (!src) continue;
    if (!src.url) {
      knowledge.push(src);
      continue;
    }
    if (isJunkHost(src.url)) continue;
    const key = hostKey(src.url);
    if (!key) continue;
    const scored = { ...src, _score: sourceScore(src, hintObj) };
    const prev = byHost.get(key);
    if (!prev || scored._score > prev._score) {
      byHost.set(key, scored);
    }
  }

  const ranked = [...byHost.values()].sort((a, b) => b._score - a._score);
  const live = ranked.filter((s) => !isAggregator(s.url) && !isLowPriority(s.url));
  const preferred = live.slice(0, 3);
  const preferredHosts = new Set(preferred.map((s) => hostKey(s.url)));

  let rest = ranked.filter((s) => !preferredHosts.has(hostKey(s.url)));
  if (!preferred.length) {
    const hook = ranked.find((s) => isAggregator(s.url));
    rest = hook
      ? [hook, ...rest.filter((s) => hostKey(s.url) !== hostKey(hook.url))]
      : rest;
  }

  const web = [...preferred, ...rest]
    .slice(0, max)
    .map(({ _score, ...src }) => ({ ...src, score: _score }));

  const out = [...web];
  for (const k of knowledge) {
    if (out.length >= max) break;
    out.push(k);
  }

  const decided = tieAsk
    ? pickOfficialWinner(web, hintObj)
    : {
      winner: preferred[0]
        ? {
          website: `https://${hostKey(preferred[0].url)}/`,
          url: preferred[0].url,
          title: preferred[0].title || '',
          score: preferred[0]._score,
          host: hostKey(preferred[0].url),
        }
        : null,
      ambiguous: false,
      candidates: [],
      questions: [],
    };

  return {
    sources: out,
    live_domains: live.length,
    preferred_domains: preferred.map((s) => hostKey(s.url)).filter(Boolean),
    winner: decided.winner,
    ambiguous: decided.ambiguous,
    candidates: decided.candidates,
    questions: decided.questions,
  };
}

function pickOfficialWinner(webSources, hints = {}) {
  const h = normalizeHints(hints);
  const pool = (webSources || []).filter((s) => s?.url && !isAggregator(s.url));
  if (!pool.length) {
    return { winner: null, ambiguous: false, candidates: [], questions: [] };
  }

  const ranked = [...pool]
    .map((s) => ({
      website: (() => {
        try {
          return `https://${hostKey(s.url)}/`;
        } catch {
          return s.url;
        }
      })(),
      url: s.url,
      title: s.title || '',
      score: typeof s.score === 'number' ? s.score : sourceScore(s, hints),
      host: hostKey(s.url),
    }))
    .sort((a, b) => b.score - a.score);

  const top = ranked[0];
  const second = ranked[1];
  const clear = !second || (top.score - second.score >= TIE_MARGIN);

  if (clear) {
    return {
      winner: top,
      ambiguous: false,
      candidates: ranked.slice(0, 3),
      questions: [],
    };
  }

  const options = ranked.slice(0, 3).map((c) => ({
    id: c.host,
    label: c.host,
    website: c.website,
    title: c.title,
    score: c.score,
  }));
  return {
    winner: null,
    ambiguous: true,
    candidates: ranked.slice(0, 3),
    questions: [{
      id: 'official_site',
      field: 'website',
      text: 'Какой сайт официальный? Несколько доменов с близкой оценкой.',
      prompt: 'Какой сайт официальный?',
      options,
    }],
  };
}

function needsOfficialRetry(query, liveDomains, hints = {}) {
  const q = String(query || '').trim();
  if (!q || ALREADY_TEMPLATED.test(q)) return false;
  if (Number(liveDomains) >= MIN_LIVE_DOMAINS) return false;
  return isCompanyQuery(q, hints);
}

function officialSiteQuery(query) {
  const q = String(query || '').trim().replace(/^["']|["']$/g, '');
  return `"${q}" официальный сайт`;
}

function cacheKey(query, engines = 'brave,google cse', hints = {}) {
  const h = normalizeHints(hints);
  const hintPart = `${h.company_name}|${h.inn}|${h.email}`;
  return crypto
    .createHash('sha256')
    .update(`${String(query || '').trim().toLowerCase()}|${engines}|${hintPart}`)
    .digest('hex');
}

function cacheGet(key) {
  const row = cache.get(key);
  if (!row) return null;
  if (Date.now() > row.expiresAt) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, row);
  return row.payload;
}

function cacheSet(key, payload) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function clearCache() {
  cache.clear();
}

module.exports = {
  refineSources,
  needsOfficialRetry,
  officialSiteQuery,
  cacheKey,
  cacheGet,
  cacheSet,
  clearCache,
  hostKey,
  isAggregator,
  isCompanyQuery,
  companyTokens,
  sourceScore,
  pickOfficialWinner,
  CACHE_TTL_MS,
  MAX_SOURCES,
  MIN_LIVE_DOMAINS,
  TIE_MARGIN,
};
