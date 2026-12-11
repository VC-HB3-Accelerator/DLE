/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * ИИ-парсер контакта (ТЗ/в-работе/TZ_CONTACT_PARSER_AI.ru.md): модель с инструментами
 * (реестр, поиск Google через dapp-browser-search, чтение страниц, SMTP) решает по каждому значению
 * колонок карточки; код перепроверяет каждое решение по сохранённому тексту страниц и ответам реестра.
 * Пишет только результат проверки — в CRM и отчёт не пишет.
 */

'use strict';

const axios = require('axios');
const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');
const userContactFilesService = require('./userContactFilesService');
const { probeEmail } = require('./emailSmtpProbeService');
const { htmlToText } = require('./orchFetchUrl');
const { safeFetchText, assertSafeUrl } = require('../utils/safeHttpFetch');
const { extractInnsFromText, extractTokensFromCrmText, normalizeWebsiteUrl } = require('../utils/siteEmailAuditLib');
const {
  normalizeEmailCandidate,
  extractEmailsFromText,
  extractPhonesFromText,
  extractMailtoTelFromHtml,
} = require('../utils/extractContactChannels');
const { isAggregatorHost } = require('../utils/aggregatorHosts');

const DEFAULT_MODEL = process.env.CONTACT_PARSER_AI_MODEL || 'qwencloud:qwen3.8-max';
const BROWSER_SEARCH_URL = process.env.BROWSER_SEARCH_URL || 'http://dapp-browser-search:8090';
const HTTP_TIMEOUT_MS = 10000;
const SEARCH_TIMEOUT_MS = 90000;

const LIMITS = { searches: 6, pages: 20, turns: 40, timeMs: 3 * 60 * 1000 };
const PAGE_TEXT_FOR_MODEL = 6000;
const PAGE_TEXT_STORED = 200000;
const PAGE_LINKS_FOR_MODEL = 40;
const PAGE_LINKS_STORED = 200;
/** Дочитка кодом неподтверждённого сайта: страниц на сайт и всего на контакт. */
const AUTO_PAGES_PER_SITE = 5;
const AUTO_PAGES_TOTAL = 12;
const LEGAL_PATHS = ['/rekvizity/', '/pravila/', '/privacy-policy/', '/politika-konfidencialnosti/', '/oferta/', '/o-kompanii/', '/about/'];
/** Служебные страницы, где обычно есть ИНН и полное название; порядок — приоритет. */
const LEGAL_LINK_RES = [
  /rekvizit|requisit|реквизит/,
  /privacy|politik|policy|konfiden|политик|конфиденц|персональн/,
  /oferta|offer|оферт|dogovor|договор|soglashen|соглашен|terms/,
  /pravila|rules|правил|legal|юридич/,
  /about|o-kompan|o-nas|о компании|о нас/,
  /contact|kontakt|контакт/,
];

/** Каталоги и справочники сверх общего deny-list: не сайт компании и не источник контактов. */
const EXTRA_AGGREGATOR_RE = /(^|\.)(vbankcenter|cataloxy|jsprav|orgs\.biz|vsem-podryad|b2b-center|marketpublishers|kontragent\.vbr|vbr|otc|olan|avito|hh|zoon|flamp|yell|spravker|bizly|rbc|sravni|banki|prodoctorov|orgpage|e-ecolog|egrul\.nalog|nalog|meatinfo|finscanner|dk\.ru|companium)(\.|$)/i;
/** Посредники «открыть чужую страницу» (r.jina.ai, allorigins, codetabs…): не ходим, чтобы не отдавать им адреса. */
const PROXY_HOST_RE = /(^|\.)(jina\.ai|allorigins\.win|codetabs\.com|corsproxy\.io|thingproxy\.freeboard\.io|cors-anywhere\.herokuapp\.com|webcache\.googleusercontent\.com|translate\.goog)$/i;
const EMBEDDED_URL_RE = /https?(:|%3a)(\/|%2f){2}/i;
/** Страница с таким числом разных ИНН — каталог, а не сайт компании. */
const CATALOG_PAGE_INNS = 3;

const DECISIONS = new Set(['ok', 'mismatch', 'not_found', 'new', 'unverified']);
const COLUMNS = ['name', 'inn', 'status', 'email', 'phone', 'website'];

// ─── нормализация ────────────────────────────────────────────────────────────

function hostOf(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

/** Последние две метки хоста: nn.gaz.ru → gaz.ru. */
function siteKey(host) {
  const parts = String(host || '').split('.').filter(Boolean);
  return parts.slice(-2).join('.');
}

function isAggregator(host) {
  return isAggregatorHost(host) || EXTRA_AGGREGATOR_RE.test(String(host || ''));
}

function isProxyUrl(url) {
  const u = new URL(url);
  return PROXY_HOST_RE.test(u.hostname) || EMBEDDED_URL_RE.test(`${u.pathname}${u.search}`);
}

/** Одна и та же страница без учёта http/https и www. */
function pageKey(url) {
  const u = new URL(url);
  return `${u.hostname.replace(/^www\./i, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

function normPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  if (d.length === 10) d = `7${d}`;
  if (d.length !== 11 || !d.startsWith('7')) return null;
  return `+${d}`;
}

function normEmail(raw) {
  return normalizeEmailCandidate(raw);
}

function fold(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е');
}

/** Значимые токены названия без ОПФ и кавычек. */
function nameTokens(name) {
  return extractTokensFromCrmText(String(name || '').replace(/[«»"'„“]/g, ' '));
}

function hasWord(haystack, token) {
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-zа-я0-9])${esc}([^a-zа-я0-9]|$)`, 'i').test(haystack);
}

function clip(value, max) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

// ─── снимок карточки ─────────────────────────────────────────────────────────

async function loadSnapshot(userId) {
  const key = getEncryptionKey();
  const uid = Number(userId);
  const q = db.getQuery();
  const extras = (await userContactFilesService.getContactExtrasMapForUserIds([uid], key))[uid] || {};
  const nameRow = (await q(
    `SELECT TRIM(CONCAT(COALESCE(decrypt_text(first_name_encrypted, $2), ''), ' ',
                        COALESCE(decrypt_text(last_name_encrypted, $2), ''))) AS name
       FROM users WHERE id = $1`,
    [uid, key]
  )).rows[0];
  if (!nameRow) throw Object.assign(new Error(`Контакт ${uid} не найден`), { status: 404 });

  const idRows = (await q(
    `SELECT decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS value,
            COALESCE(is_primary, false) AS is_primary
       FROM user_identities
      WHERE user_id = $1 AND decrypt_text(provider_encrypted, $2) IN ('email', 'website', 'phone')
      ORDER BY is_primary DESC, id ASC`,
    [uid, key]
  )).rows;

  const emails = [];
  const phones = [];
  const websites = [];
  const push = (list, value) => {
    if (value && !list.includes(value)) list.push(value);
  };
  for (const row of idRows) {
    const raw = String(row.value || '').trim();
    if (row.provider === 'email') push(emails, normEmail(raw) || raw.toLowerCase());
    if (row.provider === 'phone') push(phones, normPhone(raw) || raw);
    if (row.provider === 'website') push(websites, normalizeWebsiteUrl(raw) || raw);
  }
  if (extras.link) {
    const link = normalizeWebsiteUrl(extras.link) || extras.link;
    if (!websites.some((w) => hostOf(w) === hostOf(link))) websites.push(link);
  }

  const textInns = extractInnsFromText(`${nameRow.name}\n${extras.comment || ''}`);

  return {
    user_id: uid,
    name: nameRow.name || null,
    inn_from_text: textInns,
    email: emails,
    phone: phones,
    website: websites,
    comment: extras.comment || null,
  };
}

// ─── поиск и страницы ───────────────────────────────────────────────────────

async function webSearch(ctx, args = {}) {
  const q = String(args.q || '').trim().slice(0, 300);
  if (!q) return { error: 'empty_query' };
  if (ctx.counters.searches >= ctx.limits.searches) return { error: 'limit_searches' };
  ctx.counters.searches += 1;
  try {
    const res = await axios.get(`${BROWSER_SEARCH_URL}/search`, {
      params: { q, num: 10 },
      timeout: SEARCH_TIMEOUT_MS,
      validateStatus: () => true,
    });
    const data = res.data || {};
    if (data.error) {
      ctx.searchErrors.push({ q, error: data.error });
      return { query: q, error: data.error };
    }
    const results = (data.results || []).map((r) => ({
      position: r.position,
      url: r.url,
      host: r.host,
      aggregator: isAggregator(r.host),
      title: r.title,
      snippet: clip(r.snippet || '', 300),
    }));
    ctx.searches.push({ q, route: data.route, results: results.map((r) => r.url) });
    return { query: q, results };
  } catch (e) {
    ctx.searchErrors.push({ q, error: e.message });
    return { query: q, error: 'search_unavailable' };
  }
}

function legalRank(link) {
  const s = fold(`${link.url} ${link.text}`);
  const i = LEGAL_LINK_RES.findIndex((re) => re.test(s));
  return i < 0 ? LEGAL_LINK_RES.length : i;
}

function linksForModel(links) {
  return [...links].sort((a, b) => legalRank(a) - legalRank(b)).slice(0, PAGE_LINKS_FOR_MODEL);
}

function pageLinks(html, baseUrl) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const baseHost = hostOf(baseUrl);
  let m;
  while ((m = re.exec(String(html || ''))) && out.length < PAGE_LINKS_STORED) {
    let abs;
    try {
      abs = new URL(m[1], baseUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:/i.test(abs) || siteKey(hostOf(abs)) !== siteKey(baseHost) || seen.has(abs)) continue;
    seen.add(abs);
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    out.push({ url: abs, text });
  }
  return out;
}

async function fetchPage(ctx, args = {}, { force = false } = {}) {
  const raw = String(args.url || '').trim();
  let url;
  try {
    url = assertSafeUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).toString();
  } catch {
    return { url: raw, error: 'url_invalid' };
  }
  if (isProxyUrl(url)) return { url, error: 'proxy_forbidden' };
  if (ctx.pages.has(url)) {
    const p = ctx.pages.get(url);
    return { url, cached: true, final_url: p.final_url, status: p.status, title: p.title, error: p.error || undefined };
  }
  const same = ctx.pageKeys.get(pageKey(url));
  if (same) {
    ctx.pages.set(url, same);
    return { url, cached: true, same_as: same.url, final_url: same.final_url, status: same.status, title: same.title };
  }
  if (!force && ctx.counters.pages >= ctx.limits.pages) return { url, error: 'limit_pages' };
  if (force) ctx.counters.autoPages += 1;
  else ctx.counters.pages += 1;
  const page = { url, final_url: url, status: null, title: '', text: '', emails: [], phones: [], inns: [], links: [], error: null };
  let html = '';
  try {
    const res = await safeFetchText(url, {
      timeoutMs: HTTP_TIMEOUT_MS,
      maxBytes: 2 * 1024 * 1024,
      maxRedirects: 5,
      allowedContentTypes: ['text/', 'application/xhtml+xml'],
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
      validateStatus: (s) => s >= 200 && s < 600,
    });
    page.final_url = res.url || url;
    page.status = res.status;
    html = String(res.body || '');
    const parsed = htmlToText(html);
    page.title = parsed.title;
    page.text = parsed.text.slice(0, PAGE_TEXT_STORED);
    if (res.status >= 400) page.error = `http_${res.status}`;
  } catch (e) {
    const msg = String(e.code || e.message || e);
    page.error = /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg) ? 'dns'
      : /timeout/i.test(msg) ? 'timeout'
        : /cert|ssl|tls|self.signed|EPROTO/i.test(msg) ? 'tls'
          : /private|local/i.test(msg) ? 'blocked'
            : clip(msg, 80);
  }
  const fromHref = extractMailtoTelFromHtml(html);
  page.emails = [...new Set([...fromHref.emails, ...extractEmailsFromText(page.text)].map(normEmail).filter(Boolean))];
  page.phones = [...new Set([...fromHref.phones, ...extractPhonesFromText(page.text)].map(normPhone).filter(Boolean))];
  page.inns = extractInnsFromText(page.text);
  page.links = pageLinks(html, page.final_url);
  ctx.pages.set(url, page);
  if (page.final_url !== url) ctx.pages.set(page.final_url, page);
  if (!page.error) {
    for (const u of [url, page.final_url]) {
      try {
        ctx.pageKeys.set(pageKey(u), page);
      } catch {
        // final_url без схемы — ключ не нужен
      }
    }
  }

  return {
    url,
    final_url: page.final_url,
    status: page.status,
    error: page.error || undefined,
    title: page.title,
    emails: page.emails.slice(0, 20),
    phones: page.phones.slice(0, 20),
    inns: page.inns.slice(0, 10),
    links: linksForModel(page.links),
    text: clip(page.text, PAGE_TEXT_FOR_MODEL),
  };
}

async function smtpProbe(ctx, args = {}) {
  const email = normEmail(args.email);
  if (!email) return { error: 'bad_email' };
  if (ctx.smtp.has(email)) return ctx.smtp.get(email);
  const res = await probeEmail(email, { timeoutMs: 12000 });
  const out = { email, status: res.status, smtp_code: res.smtp_code || null, error: res.error || null };
  ctx.smtp.set(email, out);
  return out;
}

// ─── модель ─────────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `Ты проверяешь актуальность карточки компании в CRM. Задача — актуализировать каждое значение колонок, а не только добавить новое.

Колонки: name (название компании), inn, status (статус в реестре), email, phone, website.
Для КАЖДОГО значения карточки и для каждого найденного нового значения дай решение:
- ok — подтверждено источником;
- mismatch — источник даёт другое значение (укажи new_value);
- not_found — на подтверждённом сайте компании этого значения нет (будет предложено удалить);
- new — на подтверждённом сайте есть значение, которого нет в карточке (value = новое значение);
- unverified — проверить нечем (сайт не открылся, не подтверждён).

Источники и доверие:
1. Название и ИНН — ТОЛЬКО сверка с сайтом компании. Внешнего реестра в парсере нет. Если сайтом не подтверждены — unverified.
2. Сайт компании — единственный источник телефонов и почт. Сайт считается сайтом компании, только если на его страницах есть ИНН компании или её название.
3. Агрегаторы и каталоги (rusprofile, checko, list-org, saby, tbank, audit-it, spark-interfax, zachestnyibiznes, companies.rbc, focus.kontur, vbankcenter, cataloxy, jsprav, avito, 2gis, yandex maps и т.п.; в выдаче помечены aggregator=true) — никогда не сайт компании и не источник контактов. Их можно использовать только как подсказку, где искать.

Порядок:
1. Название ↔ ИНН: сверь название и ИНН (если он указан на сайте) с сайтом компании; без подтверждения — unverified.
2. Статус: без реестра проверить нечем — status unverified.
3. Сайты карточки: fetch_page главной, затем страниц «Контакты», «О компании», «Реквизиты» по ссылкам links. Найди ИНН/название, сверь каждый телефон и почту карточки.
4. Нет подтверждённого сайта — web_search. Хорошие запросы: «<название> <город> официальный сайт», «<название> ИНН <инн>», «<название> контакты», «<телефон из карточки>». Открывай кандидатов (не агрегаторов) и подтверждай.
5. Поиск не дал — открой домен корпоративной почты карточки (не mail.ru, yandex.ru, gmail.com, bk.ru, list.ru, inbox.ru, rambler.ru и т.п.): https://<домен>.
6. Все почты итога код сам проверит по SMTP. smtp_probe нужен, только чтобы выбрать между кандидатами; это доставляемость, а не принадлежность.

Правила:
- Ничего не выдумывай. Каждое ok/new/mismatch для email, phone, website должно иметь source_url — адрес страницы, которую ты открыл через fetch_page и где это значение есть в тексте. Код перепроверит, неподтверждённое будет понижено.
- Для name/inn/status без реестра результат всегда unverified.
- Заглушка, парковка домена, сайт другой организации, ошибка DNS/TLS/HTTP — website not_found или unverified с причиной в note.
- Телефон с похожими цифрами (опечатка в карточке) — mismatch с new_value.
- Телефоны в формате +7XXXXXXXXXX, почты в нижнем регистре.
- Лимиты: до ${LIMITS.searches} поисков и ${LIMITS.pages} страниц. Не трать их на агрегаторы.
- Открывай страницы только напрямую. Посредники (r.jina.ai, allorigins, codetabs, веб-кэш, переводчики и любой адрес с другим адресом внутри) запрещены. Страница уже открыта (cached) — не открывай её снова через http/https или www.
- В конце обязательно вызови submit_result. В summary коротко опиши связь данных между колонками: какая компания, какой сайт её, чем подтверждён, что устарело.`;

const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Поиск Google. Возвращает до 10 результатов: url, host, aggregator, title, snippet.',
      parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_page',
      description: 'Открыть страницу: title, текст (обрезан), найденные emails/phones/inns, ссылки внутри сайта.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'smtp_probe',
      description: 'SMTP-проверка ящика: valid / invalid / catch_all / tempfail / error.',
      parameters: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'submit_result',
      description: 'Итог проверки. Вызвать один раз в конце.',
      parameters: {
        type: 'object',
        properties: {
          columns: {
            type: 'object',
            properties: Object.fromEntries(COLUMNS.map((c) => [c, {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  value: { type: 'string' },
                  decision: { type: 'string', enum: [...DECISIONS] },
                  new_value: { type: 'string' },
                  source_url: { type: 'string' },
                  note: { type: 'string' },
                },
                required: ['value', 'decision'],
              },
            }])),
          },
          summary: { type: 'string' },
        },
        required: ['columns', 'summary'],
      },
    },
  },
];

const TOOL_IMPL = {
  web_search: webSearch,
  fetch_page: fetchPage,
  smtp_probe: smtpProbe,
};

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw || '{}'));
  } catch {
    return {};
  }
}

function addUsage(ctx, usage) {
  if (!usage) return;
  ctx.usage.calls += 1;
  ctx.usage.input += Number(usage.input) || 0;
  ctx.usage.output += Number(usage.output) || 0;
}

async function runModel(ctx, snapshot, hooks = {}) {
  const router = hooks.router || require('./orchModelRouter');
  const route = hooks.route || await router.routeForModel(ctx.model);
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Карточка контакта:\n${JSON.stringify(snapshot, null, 2)}` },
  ];
  const deadline = ctx.startedAt + ctx.limits.timeMs;
  const tools = TOOL_DEFS;
  for (let turn = 1; turn <= ctx.limits.turns; turn += 1) {
    const late = Date.now() > deadline;
    if (late) {
      messages.push({ role: 'user', content: 'Время вышло. Сразу вызови submit_result по тому, что уже проверено.' });
    }
    const res = await router.chatForRole('brief_chat', messages, {
      route,
      tools,
      toolChoice: late ? { type: 'function', function: { name: 'submit_result' } } : 'auto',
      temperature: 0.1,
      maxTokens: 6000,
    });
    addUsage(ctx, res.usage);
    ctx.turns = turn;
    const msg = res.message || { content: res.content };
    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!calls.length) {
      const parsed = res.parseJsonLoose ? res.parseJsonLoose(String(msg.content || '')) : null;
      if (parsed?.columns) return parsed;
      messages.push({ role: 'assistant', content: String(msg.content || '…') });
      messages.push({ role: 'user', content: 'Продолжай проверку инструментами; в конце вызови submit_result.' });
      continue;
    }
    messages.push({
      role: 'assistant',
      content: msg.content || null,
      tool_calls: calls.map((tc, i) => ({
        id: tc.id || `call_${turn}_${i}`,
        type: 'function',
        function: { name: tc.function?.name, arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments || {}) },
      })),
    });
    for (const [i, tc] of calls.entries()) {
      const id = tc.id || `call_${turn}_${i}`;
      const name = tc.function?.name;
      const args = parseArgs(tc.function?.arguments);
      if (name === 'submit_result') return args;
      const impl = TOOL_IMPL[name];
      let out;
      try {
        out = impl ? await impl(ctx, args) : { error: `unknown_tool:${name}` };
      } catch (e) {
        out = { error: clip(e.message || String(e), 200) };
      }
      ctx.toolLog.push({ turn, tool: name, args, error: out?.error || null });
      messages.push({ role: 'tool', tool_call_id: id, content: clip(out, 9000) });
    }
  }
  return null;
}

// ─── проверка ответа кодом ──────────────────────────────────────────────────

function knownInns(snapshot) {
  return [...new Set(snapshot.inn_from_text)];
}

function knownNames(snapshot) {
  return [snapshot.name].filter(Boolean);
}

/** Сайт подтверждён: на любой его странице есть ИНН компании или все значимые токены одного из названий. */
function confirmSites(ctx, snapshot) {
  const inns = knownInns(snapshot);
  const tokenSets = knownNames(snapshot).map(nameTokens).filter((t) => t.length);
  const bySite = new Map();
  for (const page of new Set(ctx.pages.values())) {
    const host = hostOf(page.final_url || page.url);
    if (!host || isAggregator(host)) continue;
    const key = siteKey(host);
    const entry = bySite.get(key) || { site: key, hosts: new Set(), pages: [], confirmed: false, by: null, evidence_url: null };
    entry.hosts.add(host);
    entry.pages.push(page);
    if (!entry.confirmed && page.text && !page.error && page.inns.length < CATALOG_PAGE_INNS) {
      const text = fold(`${page.title}\n${page.text}`);
      const inn = inns.find((i) => page.inns.includes(i) || text.includes(i));
      const tokens = !inn && tokenSets.find((set) => set.every((t) => hasWord(text, t)));
      if (inn || tokens) {
        entry.confirmed = true;
        entry.by = inn ? `inn:${inn}` : `name:${tokens.join(' ')}`;
        entry.evidence_url = page.final_url || page.url;
      }
    }
    bySite.set(key, entry);
  }
  return bySite;
}

/** Неподтверждённый живой сайт: код сам открывает служебные страницы (реквизиты, политика, оферта…). */
function nextAutoUrl(site, tried) {
  const live = site.pages.find((p) => p.text && !p.error);
  const origin = new URL(live.final_url || live.url).origin;
  const opened = new Set([...tried, ...site.pages.flatMap((p) => [p.url, p.final_url])]);
  const norm = (u) => String(u).replace(/\/$/, '');
  const isOpened = (u) => opened.has(u) || opened.has(norm(u)) || opened.has(`${norm(u)}/`);
  if (!isOpened(`${origin}/`)) return `${origin}/`;
  const link = [...new Map(site.pages.flatMap((p) => p.links).map((l) => [l.url, l])).values()]
    .filter((l) => !isOpened(l.url) && legalRank(l) < LEGAL_LINK_RES.length)
    .sort((a, b) => legalRank(a) - legalRank(b))[0];
  if (link) return link.url;
  const path = LEGAL_PATHS.find((p) => !isOpened(`${origin}${p}`));
  return path ? `${origin}${path}` : null;
}

async function autoConfirmSites(ctx, snapshot) {
  for (const site of confirmSites(ctx, snapshot).values()) {
    if (site.confirmed || !site.pages.some((p) => p.text && !p.error)) continue;
    const tried = new Set();
    for (let i = 0; i < AUTO_PAGES_PER_SITE && ctx.counters.autoPages < AUTO_PAGES_TOTAL; i += 1) {
      const current = confirmSites(ctx, snapshot).get(site.site);
      if (!current || current.confirmed) break;
      const url = nextAutoUrl(current, tried);
      if (!url) break;
      tried.add(url);
      await fetchPage(ctx, { url }, { force: true });
    }
  }
}

function pageFor(ctx, url) {
  if (!url) return null;
  return ctx.pages.get(url) || ctx.pages.get(String(url).replace(/\/$/, '')) || ctx.pages.get(`${String(url).replace(/\/$/, '')}/`) || null;
}

function valueOnPages(column, value, pages) {
  if (column === 'phone') {
    const p = normPhone(value);
    return Boolean(p && pages.some((pg) => pg.phones.includes(p) || pg.text.replace(/\D/g, '').includes(p.slice(2))));
  }
  if (column === 'email') {
    const e = normEmail(value);
    return Boolean(e && pages.some((pg) => pg.emails.includes(e) || fold(pg.text).includes(e)));
  }
  return false;
}

function verifyItem(ctx, sites, column, item) {
  const out = {
    value: String(item.value ?? '').trim(),
    decision: DECISIONS.has(item.decision) ? item.decision : 'unverified',
    new_value: item.new_value ? String(item.new_value).trim() : null,
    source_url: item.source_url ? String(item.source_url).trim() : null,
    note: item.note ? String(item.note).trim() : null,
    model_decision: item.decision,
    check: 'ok',
  };
  const downgrade = (reason) => {
    out.decision = 'unverified';
    out.check = reason;
  };
  const target = out.decision === 'mismatch' ? out.new_value : out.value;

  if (['name', 'inn', 'status'].includes(column)) {
    // Реестра нет: название/ИНН/статус AI не подтверждает, решение остаётся unverified.
    if (['ok', 'mismatch', 'new'].includes(out.decision)) downgrade('no_registry');
    return out;
  }

  const sourceHost = hostOf(out.source_url);
  const site = sites.get(siteKey(sourceHost));

  if (column === 'website') {
    const key = siteKey(hostOf(target));
    const s = sites.get(key);
    if (['ok', 'new', 'mismatch'].includes(out.decision)) {
      if (isAggregator(hostOf(target))) downgrade('aggregator');
      else if (!s?.confirmed) downgrade('site_not_confirmed');
      else out.source_url = out.source_url || s.evidence_url;
    }
    if (out.decision === 'not_found' && s?.confirmed) {
      out.decision = 'ok';
      out.check = 'site_confirmed_by_code';
      out.source_url = s.evidence_url;
    }
    if (out.decision === 'not_found') {
      const tried = [...new Set(ctx.pages.values())].filter((p) => siteKey(hostOf(p.url)) === key);
      if (!tried.length) downgrade('site_not_opened');
    }
    return out;
  }

  // email / phone
  const confirmedPages = [...sites.values()].filter((s) => s.confirmed).flatMap((s) => s.pages);
  if (['ok', 'new', 'mismatch'].includes(out.decision)) {
    if (!out.source_url) downgrade('no_source');
    else if (isAggregator(sourceHost)) downgrade('aggregator_source');
    else if (!site?.confirmed) downgrade('source_site_not_confirmed');
    else {
      const page = pageFor(ctx, out.source_url);
      if (!valueOnPages(column, target, page ? [page] : site.pages)) {
        if (valueOnPages(column, target, confirmedPages)) out.check = 'found_on_other_page';
        else downgrade('value_not_on_page');
      }
    }
    return out;
  }
  if (out.decision === 'not_found') {
    if (!confirmedPages.length) downgrade('no_confirmed_site');
    else if (valueOnPages(column, out.value, confirmedPages)) {
      out.decision = 'ok';
      out.check = 'found_by_code';
    }
  }
  return out;
}

function verifyResult(ctx, snapshot, result) {
  const sites = confirmSites(ctx, snapshot);
  const columns = {};
  for (const column of COLUMNS) {
    const items = Array.isArray(result?.columns?.[column]) ? result.columns[column] : [];
    columns[column] = items.map((item) => verifyItem(ctx, sites, column, item));
  }

  // значения карточки, по которым модель промолчала
  for (const column of ['email', 'phone', 'website']) {
    const seen = new Set(columns[column].map((i) => (column === 'phone' ? normPhone(i.value) : column === 'email' ? normEmail(i.value) : siteKey(hostOf(i.value)))));
    for (const value of snapshot[column]) {
      const key = column === 'phone' ? normPhone(value) : column === 'email' ? normEmail(value) : siteKey(hostOf(value));
      if (seen.has(key)) continue;
      columns[column].push(verifyItem(ctx, sites, column, { value, decision: 'not_found', note: 'модель не дала решения' }));
    }
  }

  return {
    columns,
    sites: [...sites.values()].map((s) => ({
      site: s.site,
      hosts: [...s.hosts],
      confirmed: s.confirmed,
      by: s.by,
      evidence_url: s.evidence_url,
      pages: s.pages.map((p) => ({ url: p.final_url || p.url, status: p.status, error: p.error })),
    })),
    summary: String(result?.summary || ''),
  };
}

/** SMTP по каждой почте итога; новая почта с мёртвым ящиком (550) к добавлению не предлагается. */
async function probeResultEmails(ctx, verified) {
  for (const item of verified.columns.email) {
    const email = normEmail(item.decision === 'mismatch' ? item.new_value : item.value);
    if (!email) continue;
    const probe = await smtpProbe(ctx, { email });
    item.smtp = { status: probe.status || 'error', code: probe.smtp_code || null };
    if (probe.status === 'invalid' && ['new', 'mismatch'].includes(item.decision)) {
      item.decision = 'unverified';
      item.check = 'smtp_invalid';
    }
  }
}

// ─── вход ───────────────────────────────────────────────────────────────────

/**
 * @param {number} userId
 * @param {{ model?: string, limits?: object, hooks?: object }} [opts]
 */
async function checkContact(userId, opts = {}) {
  const snapshot = await loadSnapshot(userId);
  const ctx = {
    model: opts.model || DEFAULT_MODEL,
    limits: { ...LIMITS, ...(opts.limits || {}) },
    startedAt: Date.now(),
    counters: { searches: 0, pages: 0, autoPages: 0 },
    searches: [],
    searchErrors: [],
    pages: new Map(),
    pageKeys: new Map(),
    smtp: new Map(),
    toolLog: [],
    usage: { calls: 0, input: 0, output: 0 },
    turns: 0,
  };
  let raw = null;
  let error = null;
  try {
    raw = await runModel(ctx, snapshot, opts.hooks);
    if (!raw) error = 'no_result';
  } catch (e) {
    error = clip(e.message || String(e), 300);
    logger.warn(`[contactParserAi] user ${userId}: ${error}`);
  }
  if (raw) await autoConfirmSites(ctx, snapshot);
  const verified = raw ? verifyResult(ctx, snapshot, raw) : null;
  if (verified) await probeResultEmails(ctx, verified);
  return {
    user_id: snapshot.user_id,
    model: ctx.model,
    snapshot,
    result: verified,
    raw_result: raw,
    error,
    searches: ctx.searches,
    search_errors: ctx.searchErrors,
    smtp: [...ctx.smtp.values()],
    tool_log: ctx.toolLog,
    stats: {
      seconds: Math.round((Date.now() - ctx.startedAt) / 1000),
      turns: ctx.turns,
      searches: ctx.counters.searches,
      pages: ctx.counters.pages,
      auto_pages: ctx.counters.autoPages,
      tokens_in: ctx.usage.input,
      tokens_out: ctx.usage.output,
    },
  };
}

module.exports = {
  checkContact,
  loadSnapshot,
  verifyResult,
  confirmSites,
  normPhone,
  siteKey,
  isAggregator,
  LIMITS,
  TOOL_DEFS,
};
