/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Чистые детерминированные стадии enrich_contact.
 * Здесь нет БД, HTTP, SMTP и записи в CRM — только решения по уже собранным фактам.
 */

'use strict';

const {
  isValidInn,
  extractInnsFromText,
  extractTokensFromCrmText,
  findTokenHits,
  filterCorporateEmails,
  normalizeWebsiteUrl,
} = require('./siteEmailAuditLib');

const PARSER_SUMMARY_START = '[Результат парсера]';
const PARSER_SUMMARY_END = '[/Результат парсера]';

function hostOf(raw) {
  const normalized = normalizeWebsiteUrl(raw);
  if (!normalized) return '';
  try {
    return new URL(normalized).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function hostsRelated(a, b) {
  const left = String(a || '').replace(/^www\./i, '').toLowerCase();
  const right = String(b || '').replace(/^www\./i, '').toLowerCase();
  if (!left || !right) return false;
  return left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`);
}

/** Хостинги и регистраторы: их почта на странице — признак заглушки, а не сайта компании. */
const HOSTING_EMAIL_RE = /@([a-z0-9-]+\.)*(beget\.(com|ru)|timeweb\.(ru|com)|reg\.ru|nic\.ru|sweb\.ru|spaceweb\.ru|jino\.ru|masterhost\.ru|hostland\.ru|sprinthost\.ru|majordomo\.ru|ihc\.ru|r01\.ru|ruweb\.net|hoster\.ru|fozzy\.com|tilda\.(cc|ws)|ukit\.com|wix\.com|nethouse\.ru|ucoz\.(ru|net))$/i;

function isHostingEmail(email) {
  return HOSTING_EMAIL_RE.test(String(email || '').trim());
}

function crawlSucceeded(crawl) {
  return Boolean(crawl?.pageCount && String(crawl.combinedText || '').trim());
}

/**
 * План нумерации +7: РФ — коды на 3/4/8/9; Казахстан — 700–778.
 * Остальное (+70…, +71…, +72…, +75…, +76…) — цифры из реквизитов/дат, не телефон.
 */
/** Географические коды РФ (ABC) и служебные 80x; 9xx — мобильные, принимаются целиком. */
const RU_ABC_CODES = new Set([
  '301', '302', '336', '341', '342', '343', '345', '346', '347', '349', '351', '352', '353', '365',
  '381', '382', '383', '384', '385', '388', '390', '391', '394', '395',
  '401', '411', '413', '415', '416', '421', '423', '424', '426', '427',
  '471', '472', '473', '474', '475', '481', '482', '483', '484', '485', '486', '487',
  '491', '492', '493', '494', '495', '496', '498', '499',
  '800', '801', '802', '803', '804', '805', '806', '807', '808', '809',
  '811', '812', '813', '814', '815', '816', '817', '818', '820', '821',
  '831', '833', '834', '835', '836', '840', '841', '842', '843', '844', '845', '846', '847', '848',
  '851', '855', '861', '862', '863', '865', '866', '867', '869', '871', '872', '873', '877', '878', '879',
]);
/** Казахстан: мобильные 700–708, 747, 771, 775–778; географические 71x/72x. */
const KZ_CODE_RE = /^(?:70[0-8]|71\d|72\d|747|771|77[5-8])$/;

function isPlausibleRuKzPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length !== 11 || !digits.startsWith('7')) return false;
  const code = digits.slice(1, 4);
  const subscriber = digits.slice(4);
  if (code.startsWith('9')) return true;
  if (code.startsWith('7')) return KZ_CODE_RE.test(code);
  if (!RU_ABC_CODES.has(code)) return false;
  return !subscriber.startsWith('0');
}

const REQUISITE_LABEL_RE = /(?:инн|огрнип|огрн|кпп|окпо|окато|октмо|оквэд|бик|р\/с|к\/с|расч[её]тный сч[её]т|корр?\.?\s*сч[её]т)[\s:;№#.-]*([0-9][0-9\s-]{7,30})/gi;

/**
 * Номера реквизитов со страницы: подписанные ИНН/ОГРН/КПП/БИК/счета
 * и любые длинные (12+) цифровые строки — из них extractPhones выдирает «+7…».
 */
function extractRequisiteNumbers(text) {
  const src = String(text || '');
  const out = new Set(extractInnsFromText(src));
  let m;
  REQUISITE_LABEL_RE.lastIndex = 0;
  while ((m = REQUISITE_LABEL_RE.exec(src))) {
    const digits = m[1].replace(/\D/g, '');
    if (digits.length >= 8) out.add(digits);
  }
  const longRe = /(?<!\d)\d{12,25}(?!\d)/g;
  while ((m = longRe.exec(src))) out.add(m[0]);
  return [...out];
}

/**
 * Телефон-мусор: его 10 цифр после кода страны совпадают с реквизитом
 * или являются частью длинного номера реквизита (ОГРН, счёт).
 */
function isInnDisguisedAsPhone(phone, knownNumbers = []) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return false;
  const numbers = [...new Set((knownNumbers || [])
    .map((value) => String(value || '').replace(/\D/g, ''))
    .filter((value) => value.length >= 8))];
  if (!numbers.length) return false;
  const bodies = new Set([digits]);
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    bodies.add(digits.slice(1));
  }
  return numbers.some((num) => [...bodies].some((body) =>
    body === num
    || (body.length >= 10 && num.length > body.length && num.includes(body))
    || (num.length >= 9 && body.length > num.length && body.endsWith(num))
  ));
}

function chooseCanonicalInn({ textInns = [] } = {}) {
  const text = [...new Set((textInns || [])
    .map((value) => String(value || '').replace(/\D/g, ''))
    .filter(isValidInn))];
  return {
    canonicalInn: text[0] || null,
    textInns: text,
    allInns: text,
  };
}

function addWebsiteCandidate(out, seen, raw, role, source) {
  const url = normalizeWebsiteUrl(raw);
  const host = hostOf(url);
  if (!url || !host || seen.has(host)) return;
  seen.add(host);
  out.push({ url, host, role, source: source || role });
}

/**
 * Порядок: primary CRM → secondary CRM → link → search.
 * Search разрешён только при каноническом ИНН.
 */
function buildWebsiteCandidates({
  websites = [],
  link = null,
  searchHint = null,
  canonicalInn = null,
  maxSites = 6,
} = {}) {
  const out = [];
  const seen = new Set();
  (websites || []).forEach((url, index) => {
    addWebsiteCandidate(out, seen, url, index === 0 ? 'crm_primary' : 'crm_secondary', 'crm');
  });
  addWebsiteCandidate(out, seen, link, 'crm_link', 'crm');
  if (canonicalInn && searchHint && !searchHint.ambiguous) {
    addWebsiteCandidate(out, seen, searchHint.website, 'search', 'search');
  }
  return out.slice(0, Math.max(1, Number(maxSites) || 6));
}

/**
 * confirmed — ИНН карточки на сайте либо подтверждён email/телефоном карточки.
 * rejected — на сайте есть другой ИНН.
 * probable/unknown нельзя использовать для новых email/phone.
 */
function classifyWebsiteEvidence({
  candidate,
  crawl,
  crmInns = [],
  crmName = '',
  crmEmails = [],
  crmPhoneKeys = [],
} = {}) {
  const url = candidate?.url || null;
  const host = candidate?.host || hostOf(url);
  const ok = crawlSucceeded(crawl);
  const text = String(crawl?.combinedText || '');
  const innsOnSite = ok ? extractInnsFromText(text) : [];
  const normalizedCrmInns = [...new Set((crmInns || []).map(String).filter(Boolean))];
  const innMatched = normalizedCrmInns.some((inn) => innsOnSite.includes(inn));
  const foreignInns = innsOnSite.filter((inn) => !normalizedCrmInns.includes(inn));
  const nameTokens = extractTokensFromCrmText(crmName || '');
  const nameHits = ok ? findTokenHits(text, nameTokens).hits : [];
  const lowerText = text.toLowerCase();
  const siteEmails = new Set((crawl?.emails || []).map((e) => String(e).trim().toLowerCase()));
  const hostingStub = [...siteEmails].some(isHostingEmail);
  // Почта подтверждает сайт, только если она на домене этого сайта.
  const emailsMatched = ok && !hostingStub
    ? [...new Set((crmEmails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))]
      .filter((e) => !isHostingEmail(e) && hostsRelated(e.split('@')[1], host))
      .filter((e) => siteEmails.has(e) || lowerText.includes(e))
    : [];
  const siteKeys = new Set((crawl?.phones || [])
    .map((p) => String(p).replace(/\D/g, '').slice(-10))
    .filter((k) => k.length === 10));
  const phonesMatched = ok && !hostingStub
    ? [...new Set(crmPhoneKeys || [])].filter((k) => siteKeys.has(k))
    : [];
  // Чужие ИНН рядом со своим (банк, оператор ПДн в политике) не отменяют совпадение.
  const innMismatch = Boolean(normalizedCrmInns.length && foreignInns.length && !innMatched);

  let ownership = 'unknown';
  let reason = ok ? 'no_strong_identity_signal' : 'crawl_failed';
  if (innMatched) {
    ownership = 'confirmed';
    reason = 'inn_on_site';
  } else if (innMismatch) {
    ownership = 'rejected';
    reason = 'inn_mismatch';
  } else if (emailsMatched.length) {
    ownership = 'confirmed';
    reason = 'crm_email_on_site';
  } else if (phonesMatched.length) {
    ownership = 'confirmed';
    reason = 'crm_phone_on_site';
  } else if (ok && nameHits.length) {
    ownership = 'probable';
    reason = 'name_only';
  }

  const crawlErrors = crawl?.errors || [];
  const blocked = !ok && crawlErrors.length > 0
    && crawlErrors.every((e) => /HTTP (401|403|429)\b/.test(String(e?.error || e || '')));

  return {
    ...candidate,
    crawl,
    crawlStatus: ok ? ((crawl?.errors || []).length ? 'partial' : 'ok') : 'failed',
    accessible: ok,
    blocked,
    ownership,
    reason,
    innsOnSite,
    foreignInns,
    innMatched,
    nameHits,
    emailsMatched,
    phonesMatched,
  };
}

function chooseBestConfirmedSite(siteResults = []) {
  const roleWeight = {
    crm_primary: 50,
    crm_secondary: 40,
    crm_link: 35,
    search: 20,
  };
  return [...(siteResults || [])]
    .filter((item) => item.accessible && item.ownership === 'confirmed')
    .sort((a, b) => {
      const reasonA = a.reason === 'inn_on_site' ? 100 : 70;
      const reasonB = b.reason === 'inn_on_site' ? 100 : 70;
      return (reasonB + (roleWeight[b.role] || 0)) - (reasonA + (roleWeight[a.role] || 0));
    })[0] || null;
}

function aggregateConfirmedCrawls(siteResults = []) {
  const confirmed = (siteResults || [])
    .filter((item) => item.accessible && item.ownership === 'confirmed');
  const pages = [];
  const emails = new Set();
  const phones = new Set();
  const errors = [];
  const text = [];
  for (const item of confirmed) {
    for (const page of item.crawl?.pages || []) pages.push(page);
    for (const email of filterCorporateEmails(item.crawl?.emails || [])) emails.add(email);
    for (const phone of item.crawl?.phones || []) phones.add(phone);
    for (const error of item.crawl?.errors || []) errors.push(error);
    if (item.crawl?.combinedText) text.push(item.crawl.combinedText);
  }
  return {
    startUrl: confirmed[0]?.url || null,
    pages,
    pageCount: pages.length,
    combinedText: text.join('\n\n----- SITE -----\n\n').slice(0, 80000),
    emails: [...emails],
    phones: [...phones],
    errors,
  };
}

function classifyProbe(probe) {
  const status = String(probe?.status || '');
  if (status === 'valid') return 'valid';
  if (status === 'invalid') return 'invalid';
  if (status === 'catch_all') return 'catch_all';
  return 'unchecked';
}

function deriveEmailHealth(probeRows = []) {
  if (!(probeRows || []).length) return null;
  return probeRows.some((row) => classifyProbe(row.probe) === 'valid')
    ? 'ok'
    : 'dead';
}

function deriveSiteHealth(siteResults = []) {
  const acceptedSites = (siteResults || []).filter((item) =>
    ['crm_primary', 'crm_secondary', 'crm_link'].includes(item.role)
  );
  if (!acceptedSites.length) return null;
  if (acceptedSites.some((item) => item.accessible)) return 'ok';
  // 401/403/429 — защита от ботов или авторизация: сайт жив, но проверить нечем.
  if (acceptedSites.some((item) => item.blocked)) return null;
  return 'down';
}

/**
 * Самари — только проверенные факты и явно помеченные предложения, без LLM.
 */
function buildParserSummary({
  runId = null,
  canonicalInn = null,
  siteResults = [],
  emailResults = [],
  proposedEmails = [],
  proposedPhones = [],
  proposedWebsite = null,
  suspiciousPhones = [],
  notOnSite = [],
} = {}) {
  const lines = [];
  const crmRoles = ['crm_primary', 'crm_secondary', 'crm_link'];
  if (canonicalInn) {
    lines.push(`ИНН ${canonicalInn}: проверка выполнена по данным карточки и сайтов.`);
  } else {
    const byChannel = siteResults.find((item) => item.accessible
      && (item.reason === 'crm_email_on_site' || item.reason === 'crm_phone_on_site'));
    if (byChannel) {
      const what = byChannel.reason === 'crm_email_on_site'
        ? `email ${(byChannel.emailsMatched || []).join(', ')}`
        : `телефон ${(byChannel.phonesMatched || []).map((k) => `+7${k}`).join(', ')}`;
      lines.push(`ИНН в карточке отсутствует. Сайт ${byChannel.url} подтверждён: на нём указан ${what} из карточки.`);
    } else {
      lines.push('ИНН в карточке отсутствует: новые сайты и каналы автоматически не подтверждались.');
    }
    const siteInns = [...new Set(siteResults
      .filter((item) => item.accessible && crmRoles.includes(item.role))
      .flatMap((item) => item.innsOnSite || []))];
    if (siteInns.length === 1) {
      lines.push(`На сайте найден ИНН ${siteInns[0]} — проверьте и добавьте в блок ИНН.`);
    } else if (siteInns.length > 1) {
      lines.push(`На сайте найдено несколько ИНН: ${siteInns.slice(0, 5).join(', ')} — выберите ИНН компании вручную.`);
    }
  }

  const accessibleAccepted = siteResults.filter((item) =>
    item.accessible && crmRoles.includes(item.role)
  );
  const blockedAccepted = siteResults.filter((item) =>
    !item.accessible && item.blocked && crmRoles.includes(item.role)
  );
  if (accessibleAccepted.length) {
    lines.push(`Рабочие сайты из карточки: ${accessibleAccepted.map((item) => item.url).join(', ')}.`);
  } else if (blockedAccepted.length) {
    lines.push(`Сайт закрыт от автоматической проверки (HTTP 401/403/429), проверьте вручную: ${blockedAccepted.map((item) => item.url).join(', ')}.`);
  } else if (siteResults.some((item) => crmRoles.includes(item.role))) {
    lines.push('Записанные в карточке сайты не ответили.');
  }
  if (suspiciousPhones.length) {
    lines.push(`Телефоны похожи на реквизиты, даты или имеют несуществующий код — предложено удалить: ${suspiciousPhones.join(', ')}.`);
  }
  if (notOnSite.length) {
    lines.push(`Нет на подтверждённом сайте — предложено удалить: ${notOnSite.join(', ')}.`);
  }
  if (proposedWebsite) {
    lines.push(`Найден подтверждённый сайт для принятия: ${proposedWebsite}.`);
  }

  const validCurrent = emailResults
    .filter((item) => item.origin === 'crm' && classifyProbe(item.probe) === 'valid')
    .map((item) => item.email);
  const invalidCurrent = emailResults
    .filter((item) => item.origin === 'crm' && classifyProbe(item.probe) === 'invalid')
    .map((item) => item.email);
  if (validCurrent.length) lines.push(`Почта принимает: ${validCurrent.join(', ')}.`);
  if (invalidCurrent.length) lines.push(`Почта не принимает — предложено удалить: ${invalidCurrent.join(', ')}.`);
  if (proposedEmails.length) {
    lines.push(`Найдены подтверждённые email для принятия: ${proposedEmails.join(', ')}.`);
  }
  if (proposedPhones.length) {
    lines.push(`Найдены телефоны для принятия: ${proposedPhones.join(', ')}.`);
  }

  if (!lines.length) return '';
  const runSuffix = runId ? ` Прогон #${runId}.` : '';
  return `${lines.join('\n')}${runSuffix}`.trim();
}

function stripParserSummaryBlock(comment) {
  const escapedStart = PARSER_SUMMARY_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedEnd = PARSER_SUMMARY_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(comment || '')
    .replace(new RegExp(`${escapedStart}[\\s\\S]*?${escapedEnd}\\s*`, 'g'), '')
    .trim();
}

function mergeParserSummaryComment(existingComment, summary) {
  const manual = stripParserSummaryBlock(existingComment);
  const clean = String(summary || '').trim().slice(0, 3000);
  if (!clean) return manual;
  const block = `${PARSER_SUMMARY_START}\n${clean}\n${PARSER_SUMMARY_END}`;
  return manual ? `${manual}\n\n${block}` : block;
}

module.exports = {
  PARSER_SUMMARY_START,
  PARSER_SUMMARY_END,
  isHostingEmail,
  hostOf,
  hostsRelated,
  crawlSucceeded,
  isInnDisguisedAsPhone,
  extractRequisiteNumbers,
  isPlausibleRuKzPhone,
  chooseCanonicalInn,
  buildWebsiteCandidates,
  classifyWebsiteEvidence,
  chooseBestConfirmedSite,
  aggregateConfirmedCrawls,
  classifyProbe,
  deriveEmailHealth,
  deriveSiteHealth,
  buildParserSummary,
  stripParserSummaryBlock,
  mergeParserSummaryComment,
};
