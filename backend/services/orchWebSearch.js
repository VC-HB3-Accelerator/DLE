/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * search_web: SearXNG. Без выдачи — честный пустой ответ (без HTML-scrape).
 * Refine: soft-агрегаторы, company-retry, скоринг по company_name/inn/email.
 */

const { searxngSearch } = require('./orchPageSearch');
const {
  refineSources,
  needsOfficialRetry,
  officialSiteQuery,
  cacheKey,
  cacheGet,
  cacheSet,
  MAX_SOURCES,
} = require('./orchSearchRefine');

const ENGINES_KEY = 'brave,google cse';

async function searchWeb(args = {}, hooks = {}) {
  const q = String(args.query || '').trim();
  const hints = {
    company_name: args.company_name || args.companyName || args.name || '',
    inn: args.inn || '',
    email: args.email || '',
  };
  if (!q) {
    return { query: '', sources: [], questions: [{ id: 'query', field: 'query', text: 'Что искать?' }] };
  }

  const key = cacheKey(q, ENGINES_KEY, hints);
  if (!hooks.skipCache && !args.skip_cache && !args.skipCache) {
    const hit = cacheGet(key);
    if (hit) return { ...hit, cached: true };
  }

  const base = hooks.searxngUrl !== undefined ? hooks.searxngUrl : process.env.SEARXNG_URL;
  let engine = 'none';
  let collected = [];

  if (base) {
    try {
      collected = await searxngSearch(base, q, hooks.fetch || fetch);
      if (collected.length) engine = 'searxng';
    } catch {
      collected = [];
    }
  }

  let refined = refineSources(collected, { max: MAX_SOURCES, hints, askOnTie: true });

  if (base && needsOfficialRetry(q, refined.live_domains, hints)) {
    try {
      const extra = await searxngSearch(base, officialSiteQuery(q), hooks.fetch || fetch);
      if (extra.length) {
        refined = refineSources([...collected, ...extra], { max: MAX_SOURCES, hints, askOnTie: true });
        engine = 'searxng';
      }
    } catch {
      /* один retry */
    }
  }

  const questions = [...(refined.questions || [])];
  if (!refined.sources.length) {
    questions.push({
      id: 'search_empty',
      field: 'query',
      text: base
        ? 'Поиск ничего не нашёл. Уточните запрос или укажите сайт вручную.'
        : 'SearXNG не настроен (SEARXNG_URL).',
      prompt: 'Уточните запрос или сайт',
    });
  }

  const payload = {
    query: q,
    engine,
    sources: refined.sources,
    preferred_domains: refined.preferred_domains,
    winner: refined.winner,
    ambiguous: refined.ambiguous,
    candidates: refined.candidates,
    questions,
  };
  if (!hooks.skipCache && !args.skip_cache && !args.skipCache) cacheSet(key, payload);
  return payload;
}

module.exports = {
  searchWeb,
};
