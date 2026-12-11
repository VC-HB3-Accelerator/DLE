/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Детерминированные хелперы аудита сайт ↔ корп. email (без LLM).
 */

const { isBlockedPublicEmailDomain, normalizeDomain } = require('./publicEmailDomainSet');
const { normalizeEmailCandidate } = require('./extractContactChannels');

/** Пути для audit-crawl: реквизиты / политики / согласия. */
const AUDIT_ALLOW_KEYWORDS = [
  'about', 'company', 'team', 'product', 'products', 'service', 'services',
  'pricing', 'contact', 'contacts', 'о-нас', 'компания', 'команда', 'продукт',
  'услуги', 'контакты',
  'privacy', 'policy', 'consent', 'personal-data', 'pdn', 'rekvizit', 'requisites',
  'legal', 'oferta', 'terms', 'реквизиты', 'политика', 'согласие', 'оферта',
];

const STOP_TOKENS = new Set([
  'ооо', 'ао', 'зао', 'пао', 'ип', 'нко', 'ано', 'фгуп', 'муп', 'гуп',
  'ltd', 'llc', 'inc', 'gmbh', 'sa', 'ag', 'co', 'company', 'corp',
  'г', 'гор', 'город', 'ул', 'улица', 'пр', 'проспект', 'д', 'дом',
  'инн', 'кпп', 'огрн', 'бик', 'рф', 'russia', 'россия',
  'the', 'and', 'для', 'или', 'при', 'без', 'над', 'под',
  'email', 'mail', 'тел', 'телефон', 'сайт', 'www', 'http', 'https',
  'null', 'undefined', 'none', 'test',
]);

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

/** Контрольные суммы ИНН 10 / 12 (РФ). */
function isValidInn(inn) {
  const d = onlyDigits(inn);
  if (d.length === 10) {
    const n = d.split('').map(Number);
    const w = [2, 4, 10, 3, 5, 9, 4, 6, 8];
    const sum = w.reduce((acc, wi, i) => acc + wi * n[i], 0);
    return (sum % 11) % 10 === n[9];
  }
  if (d.length === 12) {
    const n = d.split('').map(Number);
    const w1 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
    const w2 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
    const s1 = w1.reduce((acc, wi, i) => acc + wi * n[i], 0);
    const s2 = w2.reduce((acc, wi, i) => acc + wi * n[i], 0);
    return (s1 % 11) % 10 === n[10] && (s2 % 11) % 10 === n[11];
  }
  return false;
}

function extractInnsFromText(text) {
  const found = new Set();
  const re = /\b(\d{10}|\d{12})\b/g;
  let m;
  const src = String(text || '');
  while ((m = re.exec(src))) {
    if (isValidInn(m[1])) found.add(m[1]);
  }
  // «ИНН 7701…» с пробелами/дефисами
  const labeled = /инн[\s:;№#-]*([0-9\s-]{10,20})/gi;
  while ((m = labeled.exec(src))) {
    const digits = onlyDigits(m[1]);
    if (isValidInn(digits)) found.add(digits);
  }
  return [...found];
}

function normalizeToken(token) {
  return String(token || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, '')
    .trim();
}

function extractTokensFromCrmText(...parts) {
  const text = parts.filter(Boolean).join(' ');
  const raw = String(text)
    .split(/[\s,.;:!?()[\]{}"«»/\\|+=*@#]+/u)
    .map(normalizeToken)
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const t of raw) {
    if (t.length < 3) continue;
    if (STOP_TOKENS.has(t)) continue;
    if (/^\d+$/.test(t) && t.length !== 10 && t.length !== 12) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.slice(0, 40);
}

function findTokenHits(haystack, tokens, { url = null, maxEvidence = 5 } = {}) {
  const text = String(haystack || '');
  const lower = text.toLowerCase().replace(/ё/g, 'е');
  const hits = [];
  const evidence = [];
  for (const token of tokens) {
    if (!token) continue;
    const idx = lower.indexOf(token);
    if (idx < 0) continue;
    hits.push(token);
    if (evidence.length < maxEvidence) {
      const start = Math.max(0, idx - 40);
      const end = Math.min(text.length, idx + token.length + 40);
      evidence.push({
        token,
        url,
        snippet: text.slice(start, end).replace(/\s+/g, ' ').trim(),
      });
    }
  }
  return { hits, evidence };
}

function hostFromUrl(url) {
  try {
    return normalizeDomain(new URL(String(url || '')).hostname.replace(/^www\./i, ''));
  } catch {
    return '';
  }
}

function emailDomain(email) {
  const e = String(email || '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return '';
  return normalizeDomain(e.slice(at + 1));
}

/** Домен email совпадает с хостом сайта или является его родителем/субдоменом. */
function domainMatchesSite(email, siteUrl) {
  const ed = emailDomain(email);
  const host = hostFromUrl(siteUrl);
  if (!ed || !host) return false;
  if (ed === host) return true;
  if (host.endsWith(`.${ed}`)) return true;
  if (ed.endsWith(`.${host}`)) return true;
  return false;
}

/** 'same_org' | 'dealer_or_partner' */
function classifyEmailOrgRelation(email, siteUrl) {
  return domainMatchesSite(email, siteUrl) ? 'same_org' : 'dealer_or_partner';
}

/**
 * Разделить корп. email сайта: свой домен vs чужой (дилер/партнёр).
 * @returns {{ sameOrg: string[], dealerPartner: string[], tagged: Array<{email:string,kind:string}> }}
 */
function partitionEmailsBySiteDomain(emails, siteUrl) {
  const sameOrg = [];
  const dealerPartner = [];
  const tagged = [];
  for (const raw of emails || []) {
    const email = String(raw || '').trim().toLowerCase();
    if (!email) continue;
    const kind = classifyEmailOrgRelation(email, siteUrl);
    tagged.push({ email, kind });
    if (kind === 'same_org') sameOrg.push(email);
    else dealerPartner.push(email);
  }
  return { sameOrg, dealerPartner, tagged };
}

/**
 * Черновики импорта: один контакт на чужой email-домен (дилер/партнёр).
 * website угадываем как https://{domain}/; found_on — страница исходного контакта.
 */
function buildDealerPartnerDrafts({
  sourceUserId,
  foundOnUrl,
  crmName = null,
  dealerEmails = [],
  score = 'none',
} = {}) {
  const byDomain = new Map();
  for (const email of dealerEmails || []) {
    const domain = emailDomain(email);
    if (!domain) continue;
    if (!byDomain.has(domain)) byDomain.set(domain, []);
    byDomain.get(domain).push(email);
  }
  const drafts = [];
  for (const [domain, emails] of byDomain.entries()) {
    const guessedSite = normalizeWebsiteUrl(`https://${domain}/`);
    const draft = buildImportDraftContact({
      sourceUserId,
      sourceUrl: guessedSite || `https://${domain}/`,
      crmName,
      crawl: { pages: [{ title: domain, score: 50 }] },
      emailsOnSite: emails,
      innsOnSite: [],
      mismatchReasons: ['dealer_or_partner'],
      score,
      foundOnUrl: foundOnUrl || null,
      draftKind: 'dealer_or_partner',
    });
    if (draft) drafts.push(draft);
  }
  return drafts;
}

function filterCorporateEmails(emails) {
  const out = [];
  const seen = new Set();
  for (const raw of emails || []) {
    const email = normalizeEmailCandidate(raw);
    if (!email) continue;
    const domain = emailDomain(email);
    if (!domain || isBlockedPublicEmailDomain(domain)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/**
 * @param {object} args
 * @param {boolean} [args.innMatchedCrm] ИНН из CRM найден на сайте
 * @param {boolean} [args.siteHasInn] на сайте есть валидный ИНН (даже если в CRM пусто)
 * @param {boolean} [args.innFoundOnSite] alias → innMatchedCrm (обратная совместимость)
 * @returns {'strong'|'medium'|'weak'|'none'}
 */
function scoreSiteLink({
  innMatchedCrm = false,
  innFoundOnSite = false,
  siteHasInn = false,
  nameHits = [],
  commentHits = [],
  emailsOnSite = [],
  siteUrl = '',
}) {
  const crmInnHit = Boolean(innMatchedCrm || innFoundOnSite);
  const domainHit = (emailsOnSite || []).some((e) => domainMatchesSite(e, siteUrl));
  const textHits = (nameHits?.length || 0) + (commentHits?.length || 0);

  // CRM-ИНН на сайте — самый сильный сигнал
  if (crmInnHit) return 'strong';
  // В CRM ИНН нет, но на сайте есть + подтверждение имени/комментария или домена
  if (siteHasInn && (textHits > 0 || domainHit)) return 'strong';

  if (domainHit && textHits > 0) return 'strong';
  if (siteHasInn || domainHit || textHits >= 2) return 'medium';
  if (textHits === 1 || (emailsOnSite || []).length > 0) return 'weak';
  return 'none';
}

/** 'crm_match' | 'site_with_identity' | 'site_only' | 'none' */
function classifyInnSignal({
  innMatchedCrm = false,
  siteHasInn = false,
  nameHits = [],
  commentHits = [],
  emailsOnSite = [],
  siteUrl = '',
}) {
  if (innMatchedCrm) return 'crm_match';
  if (!siteHasInn) return 'none';
  const domainHit = (emailsOnSite || []).some((e) => domainMatchesSite(e, siteUrl));
  const textHits = (nameHits?.length || 0) + (commentHits?.length || 0);
  if (textHits > 0 || domainHit) return 'site_with_identity';
  return 'site_only';
}

function findInnEvidence(haystack, inns, { maxEvidence = 5 } = {}) {
  const text = String(haystack || '');
  const evidence = [];
  for (const inn of inns || []) {
    if (!inn || evidence.length >= maxEvidence) break;
    const idx = text.indexOf(inn);
    if (idx < 0) continue;
    const start = Math.max(0, idx - 40);
    const end = Math.min(text.length, idx + String(inn).length + 40);
    evidence.push({
      token: `inn:${inn}`,
      url: null,
      snippet: text.slice(start, end).replace(/\s+/g, ' ').trim(),
    });
  }
  return evidence;
}

/**
 * Когда сайт похож на другую организацию относительно карточки CRM.
 * Черновик в JSONL — без записи в CRM.
 * @returns {string[]|null} причины или null
 */
function classifySiteCrmMismatch({
  crawlStatus = 'failed',
  score = 'none',
  nameTokens = [],
  nameHits = [],
  commentHits = [],
  innsFromCrm = [],
  innsOnSite = [],
  innMatchedCrm = false,
  emailsOnSite = [],
  emailsMatched = [],
} = {}) {
  if (crawlStatus !== 'ok' && crawlStatus !== 'partial') return null;

  const siteEmails = emailsOnSite || [];
  const siteInns = innsOnSite || [];
  const hasSitePayload = siteEmails.length > 0 || siteInns.length > 0;
  if (!hasSitePayload) return null;

  const reasons = [];
  if ((innsFromCrm || []).length && siteInns.length && !innMatchedCrm) {
    reasons.push('inn_mismatch');
  }
  if ((nameTokens || []).length >= 1
      && (nameHits || []).length === 0
      && (commentHits || []).length === 0) {
    reasons.push('name_mismatch');
  }
  if ((score === 'none' || score === 'weak')
      && siteEmails.length > 0
      && (emailsMatched || []).length === 0) {
    reasons.push('unlinked_site_emails');
  }
  if (score === 'none' && hasSitePayload && !reasons.length) {
    reasons.push('no_crm_link');
  }

  if (!reasons.length) return null;

  // Хорошая связь с CRM — не плодим черновик (кроме явного конфликта ИНН)
  const linkedWell = (score === 'strong' || score === 'medium')
    && ((nameHits || []).length > 0 || (commentHits || []).length > 0 || innMatchedCrm);
  if (linkedWell && !reasons.includes('inn_mismatch')) return null;

  return [...new Set(reasons)];
}

function pickDraftName(crawl, sourceUrl) {
  const pages = [...(crawl?.pages || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
  for (const page of pages) {
    const title = String(page.title || '').replace(/\s+/g, ' ').trim();
    if (title.length >= 3 && title.length <= 160) return title;
  }
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

/**
 * Строка для ручного импорта контактов (ContactImport / import-jobs).
 * Не писать в CRM автоматически.
 */
function buildImportDraftContact({
  sourceUserId,
  sourceUrl,
  crmName = null,
  crawl = null,
  emailsOnSite = [],
  innsOnSite = [],
  mismatchReasons = [],
  score = 'none',
  foundOnUrl = null,
  draftKind = 'mismatch',
} = {}) {
  const website = normalizeWebsiteUrl(sourceUrl);
  const emails = [...new Set((emailsOnSite || []).map((e) => String(e).toLowerCase()).filter(Boolean))];
  const inns = [...new Set((innsOnSite || []).map(String).filter(Boolean))];
  if (!website && !emails.length) return null;

  const name = pickDraftName(crawl, website || sourceUrl);
  const reasonText = (mismatchReasons || []).join(', ') || draftKind || 'mismatch';
  const innPart = inns.length ? `ИНН: ${inns.slice(0, 5).join(', ')}. ` : '';
  const foundPart = foundOnUrl ? ` Найден на странице ${foundOnUrl}.` : '';
  const comment = [
    `${innPart}Черновик site-email-audit (${reasonText}).${foundPart}`,
    `Источник CRM user_id=${sourceUserId}; score=${score}; сайт=${website || sourceUrl}.`,
    crmName ? `CRM name было: ${String(crmName).slice(0, 80)}.` : null,
    'Не импортировать без проверки.',
  ].filter(Boolean).join(' ');

  return {
    name: name || null,
    email: emails[0] || null,
    emails,
    website,
    crm_link: website,
    crm_comment: comment,
    _audit: {
      source_user_id: sourceUserId,
      mismatch_reasons: mismatchReasons || [],
      draft_kind: draftKind,
      found_on_url: foundOnUrl || null,
      score,
      inns_on_site: inns,
      crm_name: crmName || null,
      draft_only: true,
      do_not_auto_import: true,
    },
  };
}

function normalizeWebsiteUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const u = new URL(value);
    if (!/^https?:$/i.test(u.protocol)) return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

module.exports = {
  AUDIT_ALLOW_KEYWORDS,
  STOP_TOKENS,
  isValidInn,
  extractInnsFromText,
  extractTokensFromCrmText,
  findTokenHits,
  hostFromUrl,
  emailDomain,
  domainMatchesSite,
  classifyEmailOrgRelation,
  partitionEmailsBySiteDomain,
  filterCorporateEmails,
  scoreSiteLink,
  classifyInnSignal,
  findInnEvidence,
  classifySiteCrmMismatch,
  pickDraftName,
  buildImportDraftContact,
  buildDealerPartnerDrafts,
  normalizeWebsiteUrl,
};
