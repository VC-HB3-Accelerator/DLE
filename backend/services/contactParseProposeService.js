/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Режим enrich_contact: crawl → contact_parse_proposals (CRM не трогаем).
 */

'use strict';

const logger = require('../utils/logger');
const db = require('../db');
const { getEncryptionKey } = require('../utils/encryptionUtils');
const userContactFilesService = require('./userContactFilesService');
const identityService = require('./identity-service');
const { crawlSite } = require('./siteCrawlerService');
const contactSiteParserService = require('./contactSiteParserService');
const {
  extractInnsFromText,
  extractTokensFromCrmText,
  findTokenHits,
  filterCorporateEmails,
  partitionEmailsBySiteDomain,
  scoreSiteLink,
  classifyInnSignal,
  normalizeWebsiteUrl,
} = require('../utils/siteEmailAuditLib');
const {
  extractEmailsFromText,
  extractPhonesFromText,
  normalizePhoneCandidate,
} = require('../utils/extractContactChannels');
const {
  isAggregatorHost,
  isAggregatorUrl,
} = require('../utils/aggregatorHosts');
const {
  chooseCanonicalInn,
  buildWebsiteCandidates,
  classifyWebsiteEvidence,
  chooseBestConfirmedSite,
  aggregateConfirmedCrawls,
  classifyProbe,
  deriveEmailHealth,
  deriveSiteHealth,
  buildParserSummary,
  mergeParserSummaryComment,
  isInnDisguisedAsPhone,
  extractRequisiteNumbers,
  isPlausibleRuKzPhone,
} = require('../utils/contactParsePipeline');

const MAX_PHONE_PROPOSALS = 3;

/** Локальные части, которые предпочитаем как основную почту (чем раньше — тем лучше). */
const PRIMARY_EMAIL_LOCALS = [
  'info', 'office', 'mail', 'contact', 'hello', 'sales', 'reception', 'admin',
];

/** Отдельная очередь на режим: долгий legacy-прогон не задерживает ИИ-прогон. */
const runChains = { legacy: Promise.resolve(), ai: Promise.resolve() };

/** Даты/годы, которые парсер ошибочно выдирает как телефон. */
function looksLikeDateDigits(digits) {
  const d = String(digits || '');
  // ДДММГГГГ
  if (/^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(19|20)\d{2}$/.test(d)) return true;
  // ГГГГММДД
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(d)) return true;
  // 20xxxxxx (часто год + мусор со страницы)
  if (/^20\d{6}$/.test(d)) return true;
  return false;
}

/** Канон для propose/CRM: только нормальный +7XXXXXXXXXX (РФ/КЗ). */
function canonicalizePhone(raw) {
  const base = normalizePhoneCandidate(raw);
  if (!base) return null;
  let digits = base.replace(/\D/g, '');
  if (looksLikeDateDigits(digits)) return null;
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = `7${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `7${digits}`;
  }
  if (digits.length !== 11 || !digits.startsWith('7')) return null;
  if (/^7(\d)\1{9}$/.test(digits)) return null;
  if (!isPlausibleRuKzPhone(digits)) return null;
  return `+${digits}`;
}

function isRuMobilePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('79');
}

/** Один основной телефон: мобильный +79…, иначе первый нормальный. */
function pickPrimaryPhone(phones) {
  const list = (phones || []).map((p) => canonicalizePhone(p)).filter(Boolean);
  if (!list.length) return null;
  return list.find(isRuMobilePhone) || list[0];
}

function hostFromUrlOrEmailDomain(siteUrl) {
  const host = hostOf(siteUrl);
  return host || '';
}

/** Оценка почты для выбора основной: свой домен сайта + info/office/mail… */
function rankEmailForPrimary(email, siteHost = '') {
  const e = String(email || '').trim().toLowerCase();
  const at = e.indexOf('@');
  if (at < 1) return -999;
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  const host = String(siteHost || '').replace(/^www\./i, '').toLowerCase();
  let score = 0;
  if (host && domain) {
    if (domain === host || domain.endsWith(`.${host}`) || host.endsWith(`.${domain}`)) {
      score += 100;
    }
  }
  const idx = PRIMARY_EMAIL_LOCALS.indexOf(local);
  if (idx >= 0) score += 40 - idx;
  else if (/^(info|office|mail|contact|hello|sales)[\d._-]*/i.test(local)) score += 12;
  else score += 1;
  return score;
}

function pickBestEmail(emails, siteHost = '') {
  let best = null;
  let bestScore = -Infinity;
  for (const raw of emails || []) {
    const email = String(raw || '').trim().toLowerCase();
    if (!email) continue;
    const score = rankEmailForPrimary(email, siteHost);
    if (score > bestScore) {
      bestScore = score;
      best = email;
    }
  }
  return best;
}

function phoneKey(raw) {
  return String(canonicalizePhone(raw) || '').replace(/\D/g, '');
}

function phonesFingerprint(list) {
  return [...new Set((list || []).map(phoneKey).filter(Boolean))].sort().join('|');
}

function phonesFromCrawl(crawl) {
  const byKey = new Map();
  const add = (raw) => {
    const phone = canonicalizePhone(raw);
    if (!phone) return;
    const key = phoneKey(phone);
    if (!key || byKey.has(key)) return;
    byKey.set(key, phone);
  };
  for (const p of crawl?.phones || []) add(p);
  for (const p of extractPhonesFromText(crawl?.combinedText || '')) add(p);
  return [...byKey.values()];
}

function hostOf(raw) {
  const url = normalizeWebsiteUrl(raw);
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function hostsRelated(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function emailsFromCrawl(crawl) {
  const set = new Set();
  for (const e of crawl.emails || []) {
    for (const x of filterCorporateEmails([e])) set.add(x);
  }
  const textEmails = extractEmailsFromText(crawl.combinedText || '');
  for (const x of filterCorporateEmails(textEmails)) set.add(x);
  return [...set];
}

function classifyCrawlStatus(crawl) {
  if (!crawl || !crawl.pageCount) return 'failed';
  if ((crawl.errors || []).length > 0) return 'partial';
  return 'ok';
}

async function loadContactRow(userId) {
  const encryptionKey = getEncryptionKey();
  const uid = Number(userId);
  const extrasMap = await userContactFilesService.getContactExtrasMapForUserIds([uid], encryptionKey);
  const extras = extrasMap[uid] || { comment: null, link: null };

  const { rows: nameRows } = await db.getQuery()(
    `SELECT TRIM(CONCAT(
       COALESCE(decrypt_text(first_name_encrypted, $2), ''),
       ' ',
       COALESCE(decrypt_text(last_name_encrypted, $2), '')
     )) AS name
     FROM users WHERE id = $1`,
    [uid, encryptionKey]
  );
  const name = String(nameRows[0]?.name || '').trim();

  const { rows: idRows } = await db.getQuery()(
    `SELECT decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS provider_id,
            COALESCE(is_primary, false) AS is_primary
     FROM user_identities
     WHERE user_id = $1
       AND decrypt_text(provider_encrypted, $2) IN ('email', 'website', 'phone')
     ORDER BY is_primary DESC, id ASC`,
    [uid, encryptionKey]
  );

  const emails = [];
  const phones = [];
  const websitesRaw = [];
  let primaryEmailRaw = null;
  let primaryPhoneRaw = null;
  for (const r of idRows) {
    const v = String(r.provider_id || '').trim();
    if (!v) continue;
    if (r.provider === 'email') {
      const email = v.toLowerCase();
      emails.push(email);
      if (r.is_primary && !primaryEmailRaw) primaryEmailRaw = email;
    }
    if (r.provider === 'website') websitesRaw.push(v);
    if (r.provider === 'phone') {
      const phone = canonicalizePhone(v) || v;
      if (phone) {
        phones.push(phone);
        if (r.is_primary && !primaryPhoneRaw) primaryPhoneRaw = phone;
      }
    }
  }
  const websites = [];
  const seenHost = new Set();
  for (const raw of websitesRaw) {
    const norm = normalizeWebsiteUrl(raw);
    if (!norm || isAggregatorUrl(norm)) continue;
    const h = hostOf(norm);
    if (!h || seenHost.has(h)) continue;
    seenHost.add(h);
    websites.push(norm);
  }
  const linkNorm = extras.link ? normalizeWebsiteUrl(extras.link) : null;
  if (linkNorm && !isAggregatorUrl(linkNorm)) {
    const h = hostOf(linkNorm);
    if (h && !seenHost.has(h)) {
      seenHost.add(h);
      websites.push(linkNorm);
    }
  }
  const websiteNorm = websites[0] || null;
  const corpEmails = filterCorporateEmails(emails);
  const innSelection = chooseCanonicalInn({
    textInns: extractInnsFromText(`${name}\n${extras.comment || ''}`),
  });
  const primaryEmail = corpEmails.includes(primaryEmailRaw) ? primaryEmailRaw : (corpEmails[0] || null);
  const normalizedPhones = [...new Map(phones.map((p) => [phoneKey(p) || `raw:${p}`, p])).values()];
  const primaryPhone = normalizedPhones.find((phone) => phoneKey(phone) === phoneKey(primaryPhoneRaw))
    || normalizedPhones[0]
    || null;

  return {
    user_id: uid,
    name: name || null,
    comment: extras.comment || null,
    website: websiteNorm,
    websites,
    link: linkNorm,
    emails: corpEmails,
    phones: normalizedPhones,
    primary_email: primaryEmail,
    primary_phone: primaryPhone,
    canonical_inn: innSelection.canonicalInn,
    inns_from_crm: innSelection.allInns,
    text_inns: innSelection.textInns,
  };
}

/** Снимки карточек для страницы отчёта (имя / почта / сайт / комментарий). */
async function loadContactSnapshotsForUserIds(userIds) {
  const ids = [...new Set((userIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const out = {};
  if (!ids.length) return out;

  const encryptionKey = getEncryptionKey();
  const extrasMap = await userContactFilesService.getContactExtrasMapForUserIds(ids, encryptionKey);

  const { rows: nameRows } = await db.getQuery()(
    `SELECT id,
            TRIM(CONCAT(
              COALESCE(decrypt_text(first_name_encrypted, $2), ''),
              ' ',
              COALESCE(decrypt_text(last_name_encrypted, $2), '')
            )) AS name
     FROM users WHERE id = ANY($1::int[])`,
    [ids, encryptionKey]
  );
  const nameById = {};
  for (const r of nameRows) {
    nameById[r.id] = String(r.name || '').trim() || null;
  }

  const { rows: idRows } = await db.getQuery()(
    `SELECT user_id,
            decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS provider_id,
            COALESCE(is_primary, false) AS is_primary
     FROM user_identities
     WHERE user_id = ANY($1::int[])
       AND decrypt_text(provider_encrypted, $2) IN ('email', 'website', 'phone')
     ORDER BY is_primary DESC, id ASC`,
    [ids, encryptionKey]
  );

  const emailsById = {};
  const phonesById = {};
  const websiteById = {};
  for (const r of idRows) {
    const uid = Number(r.user_id);
    const v = String(r.provider_id || '').trim();
    if (!v) continue;
    if (r.provider === 'email') {
      if (!emailsById[uid]) emailsById[uid] = [];
      emailsById[uid].push(v.toLowerCase());
    }
    if (r.provider === 'phone') {
      if (!phonesById[uid]) phonesById[uid] = [];
      const phone = canonicalizePhone(v) || v;
      if (phone) phonesById[uid].push(phone);
    }
    if (r.provider === 'website' && !websiteById[uid]) {
      websiteById[uid] = v;
    }
  }

  // Теги здоровья сайта/почты (для строки «Сейчас» в отчёте, даже если filter=pending).
  const healthTagNames = [
    ...Object.values(contactSiteParserService.SITE_AVAILABILITY_TAGS || {}),
    ...Object.values(contactSiteParserService.EMAIL_AVAILABILITY_TAGS || {}),
  ];
  const tagsById = {};
  try {
    const { rows: tagLinks } = await db.getQuery()(
      `SELECT l.user_id, l.tag_id,
              CASE WHEN cv.value_encrypted IS NULL THEN NULL
                   ELSE decrypt_text(cv.value_encrypted, $2) END AS tag_name
       FROM user_tag_links l
       JOIN user_rows r ON r.id = l.tag_id
       LEFT JOIN user_cell_values cv ON cv.row_id = r.id
       WHERE l.user_id = ANY($1::int[])`,
      [ids, encryptionKey]
    );
    const wanted = new Set(healthTagNames);
    for (const r of tagLinks) {
      const name = String(r.tag_name || '').trim();
      if (!wanted.has(name)) continue;
      const uid = Number(r.user_id);
      if (!tagsById[uid]) tagsById[uid] = [];
      if (!tagsById[uid].includes(name)) tagsById[uid].push(name);
    }
  } catch (e) {
    logger.warn(`[contactParsePropose] snapshot tags: ${e.message}`);
  }

  // ИНН из комментария — для колонки отчёта.
  const innsById = {};
  for (const uid of ids) {
    const extras = extrasMap[uid] || { comment: null, link: null };
    const fromText = extractInnsFromText(`${nameById[uid] || ''}\n${extras.comment || ''}`);
    if (!innsById[uid]) innsById[uid] = new Set();
    for (const inn of fromText) innsById[uid].add(String(inn));
  }

  for (const uid of ids) {
    const extras = extrasMap[uid] || { comment: null, link: null };
    const emails = filterCorporateEmails(emailsById[uid] || []);
    const phones = [...new Map((phonesById[uid] || []).map((p) => [phoneKey(p), p])).values()];
    const websiteNorm = normalizeWebsiteUrl(websiteById[uid] || extras.link || '');
    out[uid] = {
      user_id: uid,
      name: nameById[uid] || null,
      comment: extras.comment || null,
      website: websiteNorm || null,
      link: extras.link ? normalizeWebsiteUrl(extras.link) : null,
      emails,
      phones,
      tags: tagsById[uid] || [],
      inns: [...(innsById[uid] || [])],
    };
  }
  return out;
}

function buildProposalsForContact({
  row,
  crawl,
  searchHint = null,
  auditUrl = null,
  includeSiteEmails = true,
}) {
  const proposals = [];
  const stats = {
    ok: 0,
    ok_soft: 0,
    propose_website: 0,
    propose_email: 0,
    propose_phone: 0,
    propose_site_tag: 0,
    draft_other_org: 0,
    aggregator_crm_ignored: 0,
    site_search: 0,
  };

  const rawCrmUrl = row.website || null;
  const crmIsAggregator = Boolean(rawCrmUrl && isAggregatorUrl(rawCrmUrl));
  // Агрегатор в CRM не считаем «сайтом компании»
  const sourceUrl = crmIsAggregator ? null : rawCrmUrl;
  if (crmIsAggregator) stats.aggregator_crm_ignored += 1;
  const crmHost = hostOf(sourceUrl);
  const corpEmails = row.emails || [];
  const crmPhones = row.phones || [];
  const crmPhoneKeys = new Set(crmPhones.map(phoneKey).filter(Boolean));
  const crawlStatus = classifyCrawlStatus(crawl);
  const emailsOnSite = crawlStatus === 'failed' ? [] : emailsFromCrawl(crawl || {});
  const phonesOnSite = crawlStatus === 'failed' ? [] : phonesFromCrawl(crawl || {});
  const searchWebsiteEarly = searchHint?.website ? normalizeWebsiteUrl(searchHint.website) : null;
  const auditNorm = auditUrl && !isAggregatorUrl(auditUrl) ? normalizeWebsiteUrl(auditUrl) : null;
  const partitionTarget = sourceUrl
    || auditNorm
    || searchWebsiteEarly
    || '';
  const partitioned = partitionEmailsBySiteDomain(emailsOnSite, partitionTarget);
  const crmSet = new Set(corpEmails);
  const dealerNew = (partitioned.dealerPartner || []).filter((e) => !crmSet.has(e));

  const siteText = crawl?.combinedText || '';
  const innsOnSite = extractInnsFromText(siteText);
  const innsFromCrm = row.inns_from_crm || [];
  const innMatchedCrm = innsFromCrm.some((inn) => innsOnSite.includes(String(inn)));
  const nameTokens = extractTokensFromCrmText(row.name || '');
  const commentTokens = extractTokensFromCrmText(row.comment || '');
  const nameHit = findTokenHits(siteText, nameTokens);
  const commentHit = findTokenHits(siteText, commentTokens);
  const score = scoreSiteLink({
    innMatchedCrm,
    siteHasInn: innsOnSite.length > 0,
    nameHits: nameHit.hits,
    commentHits: commentHit.hits,
    emailsOnSite: partitioned.sameOrg,
    siteUrl: sourceUrl || '',
  });
  const innSignal = classifyInnSignal({
    innMatchedCrm,
    siteHasInn: innsOnSite.length > 0,
    nameHits: nameHit.hits,
    commentHits: commentHit.hits,
    emailsOnSite: partitioned.sameOrg,
    siteUrl: sourceUrl || '',
  });

  const evidenceBase = {
    crawl_status: crawlStatus,
    score,
    inn_signal: innSignal,
    inn_matched_crm: Boolean(innMatchedCrm),
    inns_from_crm: innsFromCrm,
    inns_on_site: innsOnSite.slice(0, 10),
    name_tokens_hit: nameHit.hits,
    comment_tokens_hit: commentHit.hits,
    pages_ok: crawl?.pageCount || 0,
  };

  // Поиск сайта: только если в CRM есть ИНН и он найден на страницах (иначе Т-Лизинг→tank.ru).
  const searchWebsite = searchWebsiteEarly;
  const searchHost = hostOf(searchWebsite);
  const searchReplacesCrm = Boolean(
    searchHost && (!crmHost || !hostsRelated(crmHost, searchHost))
  );
  const searchWebsiteTrusted = Boolean(innsFromCrm.length && innMatchedCrm);
  if (
    searchWebsiteTrusted
    && searchReplacesCrm
    && searchHint?.ambiguous
    && Array.isArray(searchHint.candidates)
    && searchHint.candidates.length >= 2
    && !stats.propose_website
  ) {
    const top = searchHint.candidates[0];
    proposals.push({
      field: 'website',
      verdict: 'propose_website',
      before: { website: sourceUrl },
      after: { website: top.website || null },
      evidence: {
        ...evidenceBase,
        ambiguous: true,
        search_query: searchHint.query || null,
        candidates: searchHint.candidates.slice(0, 3),
        replaces_dead_crm_site: Boolean(sourceUrl),
      },
      source: 'search',
    });
    stats.propose_website += 1;
    stats.site_search += 1;
  } else if (
    searchWebsiteTrusted
    && searchReplacesCrm
    && searchHost
    && !stats.propose_website
    && !isAggregatorHost(searchHost)
  ) {
    proposals.push({
      field: 'website',
      verdict: 'propose_website',
      before: { website: sourceUrl },
      after: { website: searchWebsite },
      evidence: {
        ...evidenceBase,
        search_query: searchHint.query || null,
        search_title: searchHint.title || null,
        search_score: searchHint.score || null,
        replaces_dead_crm_site: Boolean(sourceUrl),
      },
      source: 'search',
    });
    stats.propose_website += 1;
    stats.site_search += 1;
  } else if (searchReplacesCrm && searchHost && !searchWebsiteTrusted) {
    stats.site_search_rejected_no_inn = (stats.site_search_rejected_no_inn || 0) + 1;
  }

  // Живой другой хост → propose_website только если ИНН с карточки найден на сайте.
  const auditHost = hostOf(auditNorm);
  const altWebsiteTrusted = Boolean(innMatchedCrm);
  if (
    auditNorm
    && auditHost
    && (crawlStatus === 'ok' || crawlStatus === 'partial')
    && !stats.propose_website
    && (!crmHost || !hostsRelated(crmHost, auditHost))
    && altWebsiteTrusted
  ) {
    proposals.push({
      field: 'website',
      verdict: 'propose_website',
      before: { website: sourceUrl },
      after: { website: auditNorm },
      evidence: {
        ...evidenceBase,
        reason: 'inn_on_site',
        replaces_dead_crm_site: Boolean(sourceUrl),
      },
      source: 'crawl',
    });
    stats.propose_website += 1;
  } else if (
    auditNorm
    && auditHost
    && (crawlStatus === 'ok' || crawlStatus === 'partial')
    && (!crmHost || !hostsRelated(crmHost, auditHost))
    && !altWebsiteTrusted
    && !stats.propose_website
  ) {
    stats.site_alt_rejected_no_inn = (stats.site_alt_rejected_no_inn || 0) + 1;
  }

  // Цель: корп. почта с сайта — только если CRM-почты все мёртвые / пустые (includeSiteEmails).
  const targetUrl = sourceUrl
    || auditNorm
    || searchWebsite;

  if (
    includeSiteEmails
    && targetUrl
    && (crawlStatus === 'ok' || crawlStatus === 'partial')
    && (
      innMatchedCrm
      || (crmHost && hostsRelated(hostOf(targetUrl), crmHost))
      || (!sourceUrl && targetUrl)
    )
  ) {
    const sameForTarget = partitionEmailsBySiteDomain(emailsOnSite, targetUrl).sameOrg
      .filter((e) => !crmSet.has(e));
    const siteHost = hostFromUrlOrEmailDomain(targetUrl);
    const primaryEmailPick = corpEmails.length === 0
      ? pickBestEmail(sameForTarget, siteHost)
      : null;
    for (const email of sameForTarget) {
      proposals.push({
        field: 'email',
        verdict: 'propose_email',
        before: { emails: corpEmails },
        after: {
          email,
          make_primary: Boolean(primaryEmailPick && email === primaryEmailPick),
        },
        evidence: { ...evidenceBase, target_url: targetUrl },
        source: 'crawl',
      });
      stats.propose_email += 1;
    }
    // Чужие почты (dealer) — только в stats, не в основную таблицу отчёта.
    stats.draft_other_org += dealerNew.length;
  }

  // Телефоны: сайт (crawl); только новые относительно CRM.
  const phoneCandidates = [];
  const seenPhoneKeys = new Set(crmPhoneKeys);
  const pushPhone = (raw, source, evidenceExtra = {}) => {
    const phone = canonicalizePhone(raw);
    if (!phone) return;
    const key = phoneKey(phone);
    if (!key || seenPhoneKeys.has(key)) return;
    seenPhoneKeys.add(key);
    phoneCandidates.push({ phone, source, evidenceExtra });
  };
  // Телефоны с чужого (поискового) хоста без подтверждённого ИНН — не предлагать.
  const crawlHost = hostOf(targetUrl || auditUrl || '');
  const crawlIsCrmSite = Boolean(crmHost && crawlHost && hostsRelated(crmHost, crawlHost));
  const allowCrawlPhones = crawlIsCrmSite || innMatchedCrm || (!sourceUrl && crawlHost);
  if ((crawlStatus === 'ok' || crawlStatus === 'partial') && allowCrawlPhones) {
    for (const phone of phonesOnSite) {
      pushPhone(phone, 'crawl', { target_url: targetUrl || auditUrl || sourceUrl || null });
    }
  }
  const phoneSlice = phoneCandidates.slice(0, MAX_PHONE_PROPOSALS);
  const primaryPhonePick = crmPhones.length === 0
    ? pickPrimaryPhone(phoneSlice.map((item) => item.phone))
    : null;
  const primaryPhoneKey = primaryPhonePick ? phoneKey(primaryPhonePick) : '';
  for (const item of phoneSlice) {
    proposals.push({
      field: 'phone',
      verdict: 'propose_phone',
      before: { phones: crmPhones },
      after: {
        phone: item.phone,
        make_primary: Boolean(primaryPhoneKey && phoneKey(item.phone) === primaryPhoneKey),
      },
      evidence: { ...evidenceBase, ...item.evidenceExtra },
      source: item.source,
    });
    stats.propose_phone += 1;
  }

  return { proposals, stats, crawlStatus, score, evidenceBase };
}

async function insertProposals(runId, userId, proposals) {
  if (!proposals.length) return 0;
  const q = db.getQuery();
  let n = 0;
  for (const p of proposals) {
    const status = p.status === 'accepted' || p.status === 'rejected' || p.status === 'stale'
      ? p.status
      : 'pending';
    const decidedAt = status === 'pending' ? null : new Date().toISOString();
    await q(
      `INSERT INTO contact_parse_proposals
         (run_id, user_id, field, verdict, before_json, after_json, evidence_json, source, status, decided_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10)`,
      [
        runId,
        userId,
        p.field,
        p.verdict,
        JSON.stringify(p.before || {}),
        JSON.stringify(p.after || {}),
        JSON.stringify(p.evidence || {}),
        p.source || '',
        status,
        decidedAt,
      ]
    );
    n += 1;
  }
  return n;
}

/**
 * SMTP-проверка CRM-почт по порядку (основная первая).
 * @returns {Promise<{ email: string, probe: object, ok: boolean }[]>}
 */
async function probeEmailsInOrder(emails) {
  const emailSmtpProbe = require('./emailSmtpProbeService');
  const out = [];
  for (const raw of emails || []) {
    const email = String(raw || '').trim().toLowerCase();
    if (!email) continue;
    let probe;
    try {
      probe = await emailSmtpProbe.probeEmail(email);
    } catch (e) {
      probe = { email, status: 'error', error: e.message || String(e) };
    }
    out.push({
      email,
      probe,
      ok: emailSmtpProbe.isAcceptableMailbox(probe),
    });
  }
  return out;
}

/**
 * Основного email нет или его ящик не существует / в стоп-листе — сразу назначить основным
 * рабочий адрес: сначала из карточки, затем новый с подтверждённого сайта.
 * Непроверенный основной (временная ошибка, catch-all, бесплатная почта без проверки) не трогаем.
 * @param {Map<string,string>} cardStatus email карточки → статус SMTP
 * @param {string[]} newValidEmails новые SMTP-valid адреса с сайта в порядке предпочтения
 * @returns {Promise<{ from: string|null, to: string, source: 'card'|'site' }|null>}
 */
async function autoFixPrimaryEmail(userId, cardStatus, newValidEmails = []) {
  const rows = await identityService.listIdentitiesRaw(userId, 'email');
  const primary = rows.find((r) => r.is_primary) || null;
  const primaryEmail = primary ? String(primary.provider_id || '').toLowerCase() : null;
  if (primaryEmail && !['invalid', 'stop_list'].includes(cardStatus.get(primaryEmail))) return null;

  for (const r of rows) {
    const email = String(r.provider_id || '').toLowerCase();
    if (email === primaryEmail || cardStatus.get(email) !== 'valid') continue;
    const res = await identityService.setPrimaryIdentity(userId, r.id, { silent: true });
    if (res.success) return { from: primaryEmail, to: email, source: 'card' };
  }
  for (const email of newValidEmails) {
    const res = await identityService.addContactIdentity(userId, 'email', email, { makePrimary: true });
    if (res.success) return { from: primaryEmail, to: email, source: 'site' };
  }
  return null;
}

/** Предложение, которое автозамена основного уже выполнила, — в отчёт принятым. */
function markPrimarySwitchApplied(proposals, switched, { emails = [], evidenceBase = {}, source = 'smtp_probe' } = {}) {
  let found = false;
  for (const p of proposals) {
    if (p.verdict !== 'propose_email') continue;
    if (String(p.after?.email || '').toLowerCase() !== switched.to) continue;
    p.after = { ...p.after, make_primary: true };
    p.evidence = { ...(p.evidence || {}), auto_applied: true, auto_primary_from: switched.from };
    p.status = 'accepted';
    found = true;
  }
  if (!found) {
    proposals.push({
      field: 'email',
      verdict: 'propose_email',
      before: { emails, primary: switched.from },
      after: { email: switched.to, make_primary: true },
      evidence: { ...evidenceBase, reason: 'crm_primary_not_valid', auto_applied: true, auto_primary_from: switched.from },
      source,
      status: 'accepted',
    });
  }
}

const SEARCH_SKIP_HOST = /wikipedia\.|wiktionary\.|youtube\.|vk\.com|facebook\.|instagram\.|hh\.ru|avito\.ru|mnenia\.|otzovik\.|irecommend\.|yell\.ru|2gis\.|zoon\.ru|flamp\.ru/i;

/** Каталог/карточка на чужом домене — не «сайт компании». */
function isDirectoryLikeUrl(raw) {
  let u;
  try {
    u = new URL(normalizeWebsiteUrl(raw) || raw);
  } catch {
    return true;
  }
  const path = `${u.pathname || ''}${u.search || ''}`.toLowerCase();
  if (/[?&]id=\d+/i.test(path)) return true;
  if (/\/(company|companies|org|organization|firm|katalog|catalog|otzyv|review|mnenia)\b/i.test(path)) {
    return true;
  }
  // длинный путь на чужом бренде — скорее витрина, не корень сайта компании
  const segments = (u.pathname || '/').split('/').filter(Boolean);
  if (segments.length >= 2) return true;
  return false;
}

/**
 * Поиск официального сайта по названию + ИНН — только корень домена компании.
 * Не подставляет каталоги (gazprom-neft/mnenia и т.п.).
 * @returns {Promise<{ website: string, query: string, title?: string }|null>}
 */
async function suggestWebsiteFromSearch({ name, inn, email } = {}) {
  const company = String(name || '').trim();
  const innDigits = String(inn || '').replace(/\D/g, '');
  const mail = String(email || '').trim();
  if (!company && !innDigits && !mail) return null;
  const parts = [];
  if (company) parts.push(`"${company}"`);
  if (innDigits) parts.push(`ИНН ${innDigits}`);
  parts.push('официальный сайт');
  const query = parts.join(' ');
  try {
    const web = require('./orchWebSearch');
    const res = await web.searchWeb({
      query,
      company_name: company,
      inn: innDigits,
      email: mail,
    });

    const toCandidate = (s) => {
      const url = normalizeWebsiteUrl(s.url || s.website || s.link || '');
      if (!url || isAggregatorUrl(url) || isDirectoryLikeUrl(url)) return null;
      const h = hostOf(url);
      if (!h || isAggregatorHost(h) || SEARCH_SKIP_HOST.test(h)) return null;
      const root = normalizeWebsiteUrl(`https://${h}/`);
      return {
        website: root || url,
        host: h,
        title: s.title || s.name || null,
        score: s.score,
      };
    };

    if (res.ambiguous && Array.isArray(res.candidates) && res.candidates.length >= 2) {
      const candidates = res.candidates.map(toCandidate).filter(Boolean);
      if (candidates.length >= 2) {
        return {
          website: null,
          ambiguous: true,
          candidates,
          query,
          title: null,
        };
      }
    }

    if (res.winner) {
      const picked = toCandidate(res.winner);
      if (picked) {
        return {
          website: picked.website,
          query,
          title: picked.title,
          score: picked.score,
          ambiguous: false,
        };
      }
    }

    for (const s of res.sources || []) {
      const picked = toCandidate(s);
      if (!picked) continue;
      return {
        website: picked.website,
        query,
        title: picked.title,
        score: picked.score,
        ambiguous: false,
      };
    }
  } catch (err) {
    logger.warn(`[contactParsePropose] site search: ${err.message}`);
  }
  return null;
}

/**
 * Каналы карточки для подтверждения сайта: корпоративные email и телефоны,
 * кроме 8-80x и номеров, записанных ещё у других контактов (общие номера групп/дилеров).
 */
async function cardChannelsForSiteMatch(userId, row) {
  const crmEmails = filterCorporateEmails(row.emails || []);
  const crmPhoneKeys = [];
  const encryptionKey = getEncryptionKey();
  for (const raw of row.phones || []) {
    const canonical = canonicalizePhone(raw);
    if (!canonical) continue;
    const key = canonical.replace(/\D/g, '').slice(-10);
    if (key.startsWith('80')) continue;
    let shared = false;
    try {
      for (const variant of identityService.getIdentityLookupVariants('phone', canonical)) {
        const { rows } = await db.getQuery()(
          `SELECT 1 FROM user_identities
           WHERE provider_encrypted = encrypt_text('phone', $3)
             AND provider_id_encrypted = encrypt_text($1, $3)
             AND user_id <> $2
           LIMIT 1`,
          [variant, userId, encryptionKey]
        );
        if (rows.length) { shared = true; break; }
      }
    } catch (e) {
      logger.warn(`[contactParsePropose] shared phone check: ${e.message}`);
      shared = true;
    }
    if (!shared) crmPhoneKeys.push(key);
  }
  return { crmEmails, crmPhoneKeys };
}

async function processOneUser(runId, userId, settings) {
  const row = await loadContactRow(userId);
  let inn = row.canonical_inn || null;
  const hasName = Boolean(String(row.name || '').trim());
  // Вход: существующий канал, название или ИНН. Без идентификаторов искать нечего.
  if (!row.emails.length && !hasName && !inn) {
    return { skipped: true, reason: 'no_identity' };
  }

  // 1. Сайты: все CRM website/link. SMTP ещё не выполняется.
  const crawlOpts = {
    maxPages: settings.max_pages,
    maxBlogPages: settings.max_blog_pages,
    allowPathKeywords: settings.allow_path_keywords,
    denyPathKeywords: settings.deny_path_keywords,
    fetchTimeoutMs: settings.fetch_timeout_ms,
    maxBodyBytes: settings.max_body_bytes,
  };
  const emptyCrawl = (error) => ({
    pageCount: 0,
    emails: [],
    phones: [],
    combinedText: '',
    errors: [{ error: error || 'no_website' }],
  });
  const runCrawl = async (url) => {
    if (!url) return emptyCrawl('no_website');
    try {
      return await crawlSite(url, crawlOpts);
    } catch (e) {
      return emptyCrawl(e.message || 'crawl_failed');
    }
  };
  const initialCandidates = buildWebsiteCandidates({
    websites: row.websites,
    link: row.link,
    canonicalInn: inn,
    maxSites: 6,
  }).filter((candidate) => !isAggregatorUrl(candidate.url));

  const cardChannels = await cardChannelsForSiteMatch(userId, row);
  const siteResults = [];
  for (const candidate of initialCandidates) {
    const crawl = await runCrawl(candidate.url);
    siteResults.push(classifyWebsiteEvidence({
      candidate,
      crawl,
      crmInns: inn ? [inn] : [],
      crmName: row.name,
      ...cardChannels,
    }));
  }

  // 2. Поиск — только с валидным ИНН и только если подтверждённого живого сайта ещё нет.
  let searchHint = null;
  if (
    inn
    && settings.site_search_enabled !== false
    && !chooseBestConfirmedSite(siteResults)
  ) {
    searchHint = await suggestWebsiteFromSearch({
      name: row.name,
      inn,
      email: row.primary_email || (row.emails || [])[0] || '',
    });
    const searchCandidates = buildWebsiteCandidates({
      searchHint,
      canonicalInn: inn,
      maxSites: 1,
    }).filter((candidate) =>
      !siteResults.some((item) => hostsRelated(item.host, candidate.host))
      && !isAggregatorUrl(candidate.url)
    );
    for (const candidate of searchCandidates) {
      const crawl = await runCrawl(candidate.url);
      siteResults.push(classifyWebsiteEvidence({
        candidate,
        crawl,
        crmInns: inn ? [inn] : [],
        crmName: row.name,
        ...cardChannels,
      }));
    }
  }

  const bestSite = chooseBestConfirmedSite(siteResults);
  const trustedCrawl = aggregateConfirmedCrawls(siteResults);
  const primarySite = row.websites?.[0] || row.link || null;
  const evidenceBase = {
    inns_from_crm: row.inns_from_crm,
    sites: siteResults.map((item) => ({
      url: item.url,
      role: item.role,
      crawl_status: item.crawlStatus,
      accessible: item.accessible,
      blocked: item.blocked,
      ownership: item.ownership,
      reason: item.reason,
      inns_on_site: item.innsOnSite,
      inn_matched_crm: item.innMatched,
      crm_emails_on_site: item.emailsMatched,
      crm_phones_on_site: item.phonesMatched,
      name_hits: item.nameHits,
      errors: (item.crawl?.errors || []).slice(0, 3),
    })),
  };

  const stats = {
    propose_website: 0,
    propose_email: 0,
    propose_phone: 0,
    propose_comment: 0,
    propose_site_tag: 0,
    propose_email_tag: 0,
    draft_other_org: 0,
    email_unreachable: 0,
    site_search: searchHint ? 1 : 0,
    site_search_rejected_no_inn: 0,
    site_alt_rejected_no_inn: siteResults.filter((item) =>
      item.accessible && item.ownership !== 'confirmed'
    ).length,
    crm_email_ok: 0,
    crm_email_switch: 0,
    propose_remove_email: 0,
    propose_remove_phone: 0,
  };
  const proposals = [];

  if (
    bestSite
    && (!primarySite || !hostsRelated(hostOf(primarySite), bestSite.host))
  ) {
    proposals.push({
      field: 'website',
      verdict: 'propose_website',
      before: { website: primarySite },
      after: { website: bestSite.url, make_primary: true },
      evidence: {
        ...evidenceBase,
        reason: bestSite.reason,
        target_url: bestSite.url,
      },
      source: bestSite.source || bestSite.role,
    });
    stats.propose_website = 1;
  }

  // 3. Только теперь собираем каналы с подтверждённых сайтов.
  const crmEmailSet = new Set(row.emails || []);
  const siteEmailMap = new Map();
  const sitePhoneMap = new Map();
  const knownInnsForPhones = [
    ...(row.inns_from_crm || []),
    inn,
    ...siteResults.flatMap((site) => site.innsOnSite || []),
    ...siteResults.flatMap((site) => extractRequisiteNumbers(site.crawl?.combinedText || '')),
  ].filter(Boolean);
  for (const item of siteResults.filter((site) =>
    site.accessible && site.ownership === 'confirmed'
  )) {
    const partitioned = partitionEmailsBySiteDomain(emailsFromCrawl(item.crawl), item.url);
    for (const email of partitioned.sameOrg) {
      if (!crmEmailSet.has(email) && !siteEmailMap.has(email)) {
        siteEmailMap.set(email, item.url);
      }
    }
    stats.draft_other_org += partitioned.dealerPartner.length;
    for (const phone of phonesFromCrawl(item.crawl)) {
      const normalized = canonicalizePhone(phone);
      if (!normalized || isInnDisguisedAsPhone(normalized, knownInnsForPhones)) continue;
      const key = phoneKey(normalized);
      if (key && !sitePhoneMap.has(key)) {
        sitePhoneMap.set(key, { phone: normalized, source: 'crawl', url: item.url });
      }
    }
  }

  // 5. SMTP идёт после идентичности, сайтов и сбора полного списка кандидатов.
  const allEmailCandidates = [
    ...(row.emails || []).map((email) => ({ email, origin: 'crm', sourceUrl: null })),
    ...[...siteEmailMap.entries()].map(([email, sourceUrl]) => ({
      email,
      origin: 'crawl',
      sourceUrl,
    })),
  ].slice(0, 10);
  const probeRows = await probeEmailsInOrder(allEmailCandidates.map((item) => item.email));
  const emailResults = probeRows.map((item) => {
    const meta = allEmailCandidates.find((candidate) => candidate.email === item.email) || {};
    return { ...item, ...meta };
  });
  const emailSmtpProbe = require('./emailSmtpProbeService');
  const crmResults = emailResults.filter((item) => item.origin === 'crm');
  const primaryEmail = row.primary_email || row.emails?.[0] || null;
  const primaryResult = crmResults.find((item) => item.email === primaryEmail) || null;
  const firstCurrentValid = crmResults.find((item) => classifyProbe(item.probe) === 'valid') || null;
  stats.crm_email_ok = firstCurrentValid ? 1 : 0;

  if (
    primaryResult
    && (emailSmtpProbe.isHardInvalidMailbox(primaryResult.probe) || primaryResult.probe?.status === 'stop_list')
    && firstCurrentValid
    && firstCurrentValid.email !== primaryEmail
  ) {
    proposals.push({
      field: 'email',
      verdict: 'propose_email',
      before: { emails: row.emails, primary: primaryEmail },
      after: { email: firstCurrentValid.email, make_primary: true },
      evidence: {
        ...evidenceBase,
        reason: 'crm_primary_not_valid',
        primary_smtp: primaryResult.probe,
        smtp: firstCurrentValid.probe,
      },
      source: 'smtp_probe',
    });
    stats.crm_email_switch = 1;
    stats.propose_email += 1;
  }

  for (const item of emailResults) {
    if (item.origin === 'crm' && emailSmtpProbe.isHardInvalidMailbox(item.probe)) {
      proposals.push({
        field: 'email',
        verdict: 'propose_remove_email',
        before: { emails: row.emails, primary: primaryEmail },
        after: {
          email: item.email,
          smtp_status: item.probe?.status || 'invalid',
          smtp_code: item.probe?.smtp_code || null,
          is_primary: item.email === primaryEmail,
        },
        evidence: { ...evidenceBase, smtp: item.probe },
        source: 'smtp_probe',
      });
      stats.propose_remove_email += 1;
      continue;
    }
    if (emailSmtpProbe.isHardInvalidMailbox(item.probe)) {
      proposals.push({
        field: 'email',
        verdict: 'email_unreachable',
        before: { emails: row.emails, primary: primaryEmail },
        after: {
          email: item.email,
          smtp_status: item.probe?.status || 'invalid',
          smtp_code: item.probe?.smtp_code || null,
          is_primary: item.email === primaryEmail,
        },
        evidence: {
          ...evidenceBase,
          smtp: item.probe,
          source: item.origin,
          source_url: item.sourceUrl || null,
          auto_recorded: true,
        },
        source: 'smtp_probe',
        status: 'accepted',
      });
      stats.email_unreachable += 1;
    }
  }

  const validNewEmailResults = emailResults.filter((item) =>
    item.origin === 'crawl' && classifyProbe(item.probe) === 'valid'
  );
  const bestNewEmail = !firstCurrentValid
    ? pickBestEmail(validNewEmailResults.map((item) => item.email), bestSite?.host || '')
    : null;
  for (const item of validNewEmailResults) {
    proposals.push({
      field: 'email',
      verdict: 'propose_email',
      before: { emails: row.emails, primary: primaryEmail },
      after: {
        email: item.email,
        make_primary: Boolean(bestNewEmail && item.email === bestNewEmail),
      },
      evidence: {
        ...evidenceBase,
        target_url: item.sourceUrl,
        smtp: item.probe,
      },
      source: 'crawl',
    });
    stats.propose_email += 1;
  }

  const newValidEmails = validNewEmailResults.map((item) => item.email);
  const primarySwitch = await autoFixPrimaryEmail(
    userId,
    new Map(crmResults.map((item) => [item.email, String(item.probe?.status || '')])),
    bestNewEmail ? [bestNewEmail, ...newValidEmails.filter((e) => e !== bestNewEmail)] : newValidEmails
  );
  if (primarySwitch) {
    markPrimarySwitchApplied(proposals, primarySwitch, { emails: row.emails, evidenceBase });
    stats.auto_primary_email = 1;
  }

  const currentPhoneKeys = new Set((row.phones || []).map(phoneKey).filter(Boolean));
  const phoneCandidates = [...sitePhoneMap.values()]
    .filter((item) => !currentPhoneKeys.has(phoneKey(item.phone)))
    .slice(0, MAX_PHONE_PROPOSALS);
  const primaryPhone = row.phones?.length ? null : pickPrimaryPhone(phoneCandidates.map((item) => item.phone));
  for (const item of phoneCandidates) {
    proposals.push({
      field: 'phone',
      verdict: 'propose_phone',
      before: { phones: row.phones, primary: row.primary_phone || null },
      after: {
        phone: item.phone,
        make_primary: Boolean(primaryPhone && phoneKey(primaryPhone) === phoneKey(item.phone)),
      },
      evidence: {
        ...evidenceBase,
        target_url: item.url || null,
      },
      source: item.source,
    });
    stats.propose_phone += 1;
  }

  // 6. Автотеги считаются только по уже принятым CRM website/email.
  const siteHealth = deriveSiteHealth(siteResults);
  const currentSiteTag = await contactSiteParserService.getCurrentSiteAvailabilityTag(userId);
  if (siteHealth) {
    const siteTagName = siteHealth === 'ok'
      ? contactSiteParserService.SITE_AVAILABILITY_TAGS.ok
      : contactSiteParserService.SITE_AVAILABILITY_TAGS.down;
    proposals.push({
      field: 'tag',
      verdict: 'propose_site_tag',
      before: { tag: currentSiteTag },
      after: { tag: siteTagName },
      evidence: {
        ...evidenceBase,
        auto_applied: true,
        accepted_sites_only: true,
      },
      source: 'crawl',
      status: 'accepted',
    });
    stats.propose_site_tag = 1;
  }

  const emailHealth = primarySwitch ? 'ok' : deriveEmailHealth(crmResults);
  const emailTagName = emailHealth === 'ok'
    ? contactSiteParserService.EMAIL_AVAILABILITY_TAGS.ok
    : emailHealth === 'dead'
      ? contactSiteParserService.EMAIL_AVAILABILITY_TAGS.dead
      : null;
  const currentEmailTag = await contactSiteParserService.getCurrentEmailAvailabilityTag(userId);
  if (emailTagName) {
    proposals.push({
      field: 'tag',
      verdict: 'propose_email_tag',
      before: { tag: currentEmailTag },
      after: { tag: emailTagName },
      evidence: {
        ...evidenceBase,
        auto_applied: true,
        probes: crmResults.map((item) => ({
          email: item.email,
          status: classifyProbe(item.probe),
          smtp_code: item.probe?.smtp_code || null,
          error: item.probe?.error || null,
        })),
        first_ok: firstCurrentValid?.email || null,
      },
      source: 'smtp_probe',
      status: 'accepted',
    });
    stats.propose_email_tag = 1;
  }

  const suspiciousPhones = (row.phones || []).filter((phone) => {
    const canonical = canonicalizePhone(phone);
    if (canonical) return isInnDisguisedAsPhone(canonical, knownInnsForPhones);
    const raw = String(phone || '').trim();
    return !(raw.startsWith('+') && !raw.startsWith('+7'));
  });
  for (const phone of suspiciousPhones) {
    proposals.push({
      field: 'phone',
      verdict: 'propose_remove_phone',
      before: { phones: row.phones, primary: row.primary_phone || null },
      after: { phone, is_primary: phone === row.primary_phone },
      evidence: { ...evidenceBase, reason: 'requisite_or_invalid_code' },
      source: 'parser',
    });
    stats.propose_remove_phone += 1;
  }

  // «Нет на сайте» значит что-то, только если каждый сайт карточки открылся и подтверждён:
  // иначе контакты могут относиться к непроверенному сайту (группы компаний, филиалы).
  const ownSites = siteResults.filter((site) => site.accessible && site.ownership === 'confirmed');
  const cardSitesAllConfirmed = siteResults
    .filter((site) => String(site.role || '').startsWith('crm_'))
    .every((site) => site.accessible && site.ownership === 'confirmed');
  const ownHosts = ownSites.map((site) => hostOf(site.url)).filter(Boolean);
  if (ownSites.length && cardSitesAllConfirmed) {
    const siteUrls = ownSites.map((site) => site.url);
    const siteText = ownSites.map((site) => String(site.crawl?.combinedText || '')).join('\n').toLowerCase();
    const siteDigits = siteText.replace(/\D/g, '');
    const siteEmailSet = new Set(ownSites.flatMap((site) =>
      (site.crawl?.emails || []).map((e) => String(e).trim().toLowerCase())));
    const sitePhoneKeys = new Set(ownSites.flatMap((site) =>
      (site.crawl?.phones || []).map((p) => phoneKey(canonicalizePhone(p) || p)).filter(Boolean)));
    const alreadyRemoved = new Set(proposals
      .filter((p) => p.verdict === 'propose_remove_email')
      .map((p) => String(p.after.email || '').toLowerCase()));
    for (const email of row.emails || []) {
      const lower = String(email || '').trim().toLowerCase();
      if (!lower || alreadyRemoved.has(lower)) continue;
      if (siteEmailSet.has(lower) || siteText.includes(lower)) continue;
      // Адрес на домене своего сайта — почта сотрудника, домен сам подтверждает принадлежность.
      if (ownHosts.some((h) => hostsRelated(lower.split('@')[1], h))) continue;
      proposals.push({
        field: 'email',
        verdict: 'propose_remove_email',
        before: { emails: row.emails, primary: primaryEmail },
        after: { email, is_primary: email === primaryEmail },
        evidence: { ...evidenceBase, reason: 'not_on_site', sites: siteUrls },
        source: 'crawl',
      });
      stats.propose_remove_email += 1;
    }
    const junk = new Set(suspiciousPhones);
    for (const phone of row.phones || []) {
      if (junk.has(phone)) continue;
      const key = phoneKey(canonicalizePhone(phone) || phone);
      if (!key || sitePhoneKeys.has(key) || siteDigits.includes(key)) continue;
      proposals.push({
        field: 'phone',
        verdict: 'propose_remove_phone',
        before: { phones: row.phones, primary: row.primary_phone || null },
        after: { phone, is_primary: phone === row.primary_phone },
        evidence: { ...evidenceBase, reason: 'not_on_site', sites: siteUrls },
        source: 'crawl',
      });
      stats.propose_remove_phone += 1;
    }
  }

  // Принятое удаление не должно делать stale соседние propose_email/propose_phone.
  const removableEmails = new Set(proposals
    .filter((p) => p.verdict === 'propose_remove_email')
    .map((p) => String(p.after.email || '').toLowerCase()));
  const removablePhones = new Set(proposals
    .filter((p) => p.verdict === 'propose_remove_phone')
    .map((p) => p.after.phone));
  for (const p of proposals) {
    if (p.verdict === 'propose_email' && removableEmails.size) {
      p.before = {
        ...p.before,
        emails: (p.before.emails || []).filter((e) => !removableEmails.has(String(e || '').toLowerCase())),
        primary_removable: removableEmails.has(String(p.before.primary || '').toLowerCase()),
      };
    }
    if (p.verdict === 'propose_phone' && removablePhones.size) {
      p.before = {
        ...p.before,
        phones: (p.before.phones || []).filter((ph) => !removablePhones.has(ph)),
        primary_removable: removablePhones.has(p.before.primary),
      };
    }
  }

  // 7. Детерминированное дополнение к comment — отдельное pending-предложение.
  const summary = buildParserSummary({
    runId,
    canonicalInn: inn,
    siteResults,
    emailResults,
    proposedEmails: validNewEmailResults.map((item) => item.email),
    proposedPhones: phoneCandidates.map((item) => item.phone),
    proposedWebsite: stats.propose_website ? bestSite?.url : null,
    suspiciousPhones,
    notOnSite: proposals
      .filter((p) => p.evidence?.reason === 'not_on_site')
      .map((p) => p.after.email || p.after.phone),
  });
  if (summary) {
    proposals.push({
      field: 'comment',
      verdict: 'propose_comment',
      before: { comment: String(row.comment || '').trim() },
      after: {
        comment: summary,
        mode: 'replace_parser_summary_block',
        run_id: runId,
      },
      evidence: {
        ...evidenceBase,
        deterministic: true,
      },
      source: 'parser_summary',
    });
    stats.propose_comment = 1;
  }

  // 8. Сначала фиксируем полный отчёт, затем применяем автотеги и снимаем очередь.
  const written = await insertProposals(runId, userId, proposals);
  if (siteHealth === 'ok') {
    await contactSiteParserService.applySiteAvailabilityTag(
      userId,
      contactSiteParserService.SITE_AVAILABILITY_TAGS.ok
    );
  } else if (siteHealth === 'down') {
    await contactSiteParserService.applySiteAvailabilityTag(
      userId,
      contactSiteParserService.SITE_AVAILABILITY_TAGS.down
    );
  } else {
    await contactSiteParserService.clearSiteAvailabilityTags(userId);
  }
  if (emailTagName) {
    await contactSiteParserService.applyEmailAvailabilityTag(userId, emailTagName);
  } else {
    await contactSiteParserService.clearEmailAvailabilityTags(userId);
  }

  try {
    await contactSiteParserService.removeParseQueueTag(userId);
  } catch (e) {
    logger.warn(`[contactParsePropose] remove parse queue tag: ${e.message}`);
  }

  return {
    skipped: false,
    written,
    crawlStatus: trustedCrawl.pageCount ? 'ok' : 'failed',
    score: bestSite ? 'strong' : 'none',
    stats,
  };
}

async function cancelRun(runId) {
  const id = Number(runId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const run = await getRun(id);
  if (!run) return null;
  if (['done', 'failed', 'cancelled'].includes(run.status)) return run;
  await bumpRun(id, {
    status: 'cancelled',
    finished_at: new Date().toISOString(),
  });
  return getRun(id);
}

/** Удалить прогон и все его предложения (CASCADE). */
async function deleteRun(runId) {
  const id = Number(runId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'bad_id' };
  const run = await getRun(id);
  if (!run) return { ok: false, error: 'not_found' };
  if (run.status === 'running') {
    await cancelRun(id);
  }
  await db.getQuery()('DELETE FROM contact_parse_runs WHERE id = $1', [id]);
  return { ok: true, deleted_id: id };
}

async function bumpRun(runId, patch) {
  const sets = [];
  const params = [];
  let i = 1;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'stats_merge') continue;
    sets.push(`${k} = $${i}`);
    params.push(v);
    i += 1;
  }
  if (patch.stats_merge) {
    sets.push(`stats = COALESCE(stats, '{}'::jsonb) || $${i}::jsonb`);
    params.push(JSON.stringify(patch.stats_merge));
    i += 1;
  }
  params.push(runId);
  await db.getQuery()(
    `UPDATE contact_parse_runs SET ${sets.join(', ')} WHERE id = $${i}`,
    params
  );
}

function buildAiSummary(runId, check) {
  const { snapshot, result } = check;
  const cols = result.columns;
  const lines = [`Проверка ИИ ${new Date().toISOString().slice(0, 10)}.`];

  for (const column of ['name', 'inn', 'status']) {
    for (const item of cols[column] || []) {
      if (item.decision === 'mismatch') {
        lines.push(`${column === 'name' ? 'Название' : column === 'inn' ? 'ИНН' : 'Статус'}: в карточке «${item.value}», по реестру «${item.new_value}».`);
      }
    }
  }

  const confirmed = result.sites.filter((s) => s.confirmed);
  for (const s of confirmed) {
    const by = String(s.by || '').startsWith('inn:') ? `ИНН ${s.by.slice(4)}` : `название «${String(s.by || '').slice(5)}»`;
    lines.push(`Сайт ${s.site} подтверждён: ${by}.`);
  }
  const unconfirmed = result.sites.filter((s) => !s.confirmed);
  if (unconfirmed.length) {
    lines.push(`Не подтверждены: ${unconfirmed.map((s) => {
      const errs = [...new Set(s.pages.map((p) => p.error).filter(Boolean))];
      return errs.length ? `${s.site} (${errs.join(', ')})` : s.site;
    }).join(', ')}.`);
  }

  const label = { email: 'Почта', phone: 'Телефоны', website: 'Сайты' };
  for (const column of ['email', 'phone', 'website']) {
    const items = cols[column] || [];
    const pick = (d) => items.filter((i) => i.decision === d);
    if (pick('ok').length) lines.push(`${label[column]} подтверждены: ${pick('ok').map((i) => i.value).join(', ')}.`);
    if (pick('new').length) lines.push(`${label[column]} новые: ${pick('new').map((i) => i.value).join(', ')}.`);
    if (pick('mismatch').length) lines.push(`${label[column]} расхождение: ${pick('mismatch').map((i) => `${i.value} → ${i.new_value}`).join(', ')}.`);
    if (pick('not_found').length) lines.push(`${label[column]} нет на сайте — предложено удалить: ${pick('not_found').map((i) => i.value).join(', ')}.`);
    if (pick('unverified').length) lines.push(`${label[column]} не проверены: ${pick('unverified').map((i) => i.value).join(', ')}.`);
  }
  const dead = (cols.email || []).filter((i) => i.smtp?.status === 'invalid').map((i) => i.value);
  if (dead.length) lines.push(`Почта не принимает: ${dead.join(', ')}.`);
  if (result.summary) lines.push(`Итог: ${result.summary}`);
  return `${lines.join('\n')} Прогон #${runId}.`;
}

/** Режим ai: решения contactParserAiService → те же предложения отчёта, запись только после Accept. */
async function processOneUserAi(runId, userId) {
  const contactParserAi = require('./contactParserAiService');
  const check = await contactParserAi.checkContact(userId);
  if (!check.result) throw new Error(check.error || 'ai_no_result');

  const { snapshot, result } = check;
  const cols = result.columns;
  const stats = {};
  const bump = (key) => { stats[key] = (stats[key] || 0) + 1; };
  for (const column of Object.keys(cols)) {
    for (const item of cols[column]) bump(`ai_${column}_${item.decision}`);
  }
  const confirmedSites = result.sites.filter((s) => s.confirmed);
  if (confirmedSites.length) bump('ai_site_confirmed');

  const evidenceBase = {
    ai: true,
    model: check.model,
    sites: confirmedSites.map((s) => ({ url: s.evidence_url, accessible: true, ownership: 'confirmed', by: s.by })),
    ai_stats: check.stats,
  };
  const itemEvidence = (item, extra = {}) => ({
    ...evidenceBase,
    source_url: item.source_url || null,
    target_url: item.source_url || null,
    note: item.note || null,
    check: item.check,
    model_decision: item.model_decision,
    ...(item.smtp ? { smtp: item.smtp } : {}),
    ...extra,
  });
  const primaryEmail = snapshot.email[0] || null;
  const primaryPhone = snapshot.phone[0] || null;
  const proposals = [];
  const removeReason = (item) => (item.decision === 'mismatch' ? 'mismatch' : 'not_on_site');
  const ownHosts = confirmedSites.flatMap((s) => s.hosts || [s.site]);
  const cardSitesAllConfirmed = snapshot.website.every((w) =>
    confirmedSites.some((s) => (s.hosts || [s.site]).some((h) => hostsRelated(h, hostOf(w)))));
  const mayRemove = (item, column) => {
    if (item.decision === 'mismatch') return true;
    if (!cardSitesAllConfirmed) return false;
    if (column === 'email') return !ownHosts.some((h) => hostsRelated(String(item.value).split('@')[1], h));
    return true;
  };

  const cardEmailSet = new Set(snapshot.email);
  for (const item of cols.email) {
    if (['new', 'mismatch'].includes(item.decision)) {
      const email = String(item.decision === 'mismatch' ? item.new_value : item.value).trim().toLowerCase();
      if (email && !cardEmailSet.has(email)) {
        proposals.push({
          field: 'email',
          verdict: 'propose_email',
          before: { emails: snapshot.email, primary: primaryEmail },
          after: { email, make_primary: !snapshot.email.length && !proposals.some((p) => p.verdict === 'propose_email') },
          evidence: itemEvidence(item),
          source: 'ai',
        });
      }
    }
    const cardEmail = String(item.value || '').trim().toLowerCase();
    if (['not_found', 'mismatch'].includes(item.decision) && snapshot.email.includes(cardEmail) && mayRemove(item, 'email')) {
      proposals.push({
        field: 'email',
        verdict: 'propose_remove_email',
        before: { emails: snapshot.email, primary: primaryEmail },
        after: { email: cardEmail, is_primary: cardEmail === primaryEmail },
        evidence: itemEvidence(item, { reason: removeReason(item) }),
        source: 'ai',
      });
    }
  }

  const cardPhoneKeys = new Set(snapshot.phone.map(phoneKey).filter(Boolean));
  for (const item of cols.phone) {
    if (['new', 'mismatch'].includes(item.decision)) {
      const phone = canonicalizePhone(item.decision === 'mismatch' ? item.new_value : item.value);
      if (phone && !cardPhoneKeys.has(phoneKey(phone))) {
        proposals.push({
          field: 'phone',
          verdict: 'propose_phone',
          before: { phones: snapshot.phone, primary: primaryPhone },
          after: { phone, make_primary: !snapshot.phone.length && !proposals.some((p) => p.verdict === 'propose_phone') },
          evidence: itemEvidence(item),
          source: 'ai',
        });
      }
    }
    const cardPhone = snapshot.phone.find((p) => phoneKey(p) && phoneKey(p) === phoneKey(item.value));
    if (['not_found', 'mismatch'].includes(item.decision) && cardPhone && mayRemove(item, 'phone')) {
      proposals.push({
        field: 'phone',
        verdict: 'propose_remove_phone',
        before: { phones: snapshot.phone, primary: primaryPhone },
        after: { phone: cardPhone, is_primary: cardPhone === primaryPhone },
        evidence: itemEvidence(item, { reason: removeReason(item) }),
        source: 'ai',
      });
    }
  }

  const cardSiteHosts = snapshot.website.map(hostOf).filter(Boolean);
  for (const item of cols.website) {
    if (['new', 'mismatch'].includes(item.decision)) {
      const site = normWebsite(item.decision === 'mismatch' ? item.new_value : item.value);
      if (site && !cardSiteHosts.some((h) => hostsRelated(h, hostOf(site)))) {
        proposals.push({
          field: 'website',
          verdict: 'propose_website',
          before: { website: snapshot.website[0] || null },
          after: { website: site, make_primary: !snapshot.website.length },
          evidence: itemEvidence(item),
          source: 'ai',
        });
      }
    }
    if (['not_found', 'mismatch'].includes(item.decision)) {
      const card = snapshot.website.find((w) => hostOf(w) === hostOf(item.value));
      if (card) {
        proposals.push({
          field: 'website',
          verdict: 'propose_remove_website',
          before: { websites: snapshot.website },
          after: { website: card },
          evidence: itemEvidence(item, { reason: removeReason(item) }),
          source: 'ai',
        });
      }
    }
  }

  // Принятое удаление не должно делать stale соседние propose_email/propose_phone.
  const removableEmails = new Set(proposals.filter((p) => p.verdict === 'propose_remove_email').map((p) => p.after.email));
  const removablePhones = new Set(proposals.filter((p) => p.verdict === 'propose_remove_phone').map((p) => p.after.phone));
  for (const p of proposals) {
    if (p.verdict === 'propose_email' && removableEmails.size) {
      p.before = { ...p.before, emails: p.before.emails.filter((e) => !removableEmails.has(e)), primary_removable: removableEmails.has(p.before.primary) };
    }
    if (p.verdict === 'propose_phone' && removablePhones.size) {
      p.before = { ...p.before, phones: p.before.phones.filter((ph) => !removablePhones.has(ph)), primary_removable: removablePhones.has(p.before.primary) };
    }
  }
  const cardStatus = new Map(cols.email
    .filter((i) => i.decision !== 'mismatch' && i.smtp && cardEmailSet.has(String(i.value || '').trim().toLowerCase()))
    .map((i) => [String(i.value).trim().toLowerCase(), i.smtp.status]));
  const newValidEmails = proposals
    .filter((p) => p.verdict === 'propose_email' && p.evidence?.smtp?.status === 'valid')
    .map((p) => p.after.email);
  const primarySwitch = await autoFixPrimaryEmail(userId, cardStatus, newValidEmails);
  if (primarySwitch) {
    markPrimarySwitchApplied(proposals, primarySwitch, { emails: snapshot.email, evidenceBase, source: 'ai' });
  }
  for (const p of proposals) bump(p.verdict);

  const siteTag = confirmedSites.length
    ? contactSiteParserService.SITE_AVAILABILITY_TAGS.ok
    : snapshot.website.length && result.sites.length && result.sites.every((s) => s.pages.every((pg) => pg.error))
      ? contactSiteParserService.SITE_AVAILABILITY_TAGS.down
      : null;
  const cardProbes = cols.email.filter((i) => cardEmailSet.has(String(i.value || '').trim().toLowerCase()) && i.smtp);
  const emailTag = primarySwitch
    ? contactSiteParserService.EMAIL_AVAILABILITY_TAGS.ok
    : !cardProbes.length
      ? null
      : cardProbes.some((i) => i.smtp.status === 'valid')
        ? contactSiteParserService.EMAIL_AVAILABILITY_TAGS.ok
        : cardProbes.every((i) => i.smtp.status === 'invalid' || i.smtp.status === 'stop_list')
          ? contactSiteParserService.EMAIL_AVAILABILITY_TAGS.dead
          : null;
  if (siteTag) {
    proposals.push({
      field: 'tag',
      verdict: 'propose_site_tag',
      before: { tag: await contactSiteParserService.getCurrentSiteAvailabilityTag(userId) },
      after: { tag: siteTag },
      evidence: { ...evidenceBase, auto_applied: true },
      source: 'ai',
      status: 'accepted',
    });
  }
  if (emailTag) {
    proposals.push({
      field: 'tag',
      verdict: 'propose_email_tag',
      before: { tag: await contactSiteParserService.getCurrentEmailAvailabilityTag(userId) },
      after: { tag: emailTag },
      evidence: { ...evidenceBase, auto_applied: true, probes: cardProbes.map((i) => ({ email: i.value, status: i.smtp.status, smtp_code: i.smtp.code })) },
      source: 'ai',
      status: 'accepted',
    });
  }

  proposals.push({
    field: 'comment',
    verdict: 'propose_comment',
    before: { comment: String(snapshot.comment || '').trim() },
    after: { comment: buildAiSummary(runId, check), mode: 'replace_parser_summary_block', run_id: runId },
    evidence: { ...evidenceBase, deterministic: false },
    source: 'ai',
  });

  const written = await insertProposals(runId, userId, proposals);
  if (siteTag) await contactSiteParserService.applySiteAvailabilityTag(userId, siteTag);
  if (emailTag) await contactSiteParserService.applyEmailAvailabilityTag(userId, emailTag);
  try {
    await contactSiteParserService.removeParseQueueTag(userId);
  } catch (e) {
    logger.warn(`[contactParsePropose] remove parse queue tag: ${e.message}`);
  }
  return { skipped: false, written, stats };
}

async function executeRun(runId) {
  const settings = await contactSiteParserService.getSettings();
  const { rows } = await db.getQuery()(
    'SELECT * FROM contact_parse_runs WHERE id = $1',
    [runId]
  );
  const run = rows[0];
  if (!run) return;

  if (['done', 'failed', 'cancelled'].includes(run.status)) return;

  const allUserIds = Array.isArray(run.user_ids) ? run.user_ids.map(Number).filter((id) => id > 0) : [];
  const resumed = run.status === 'running';
  // Контакт с уже записанными предложениями не обрабатываем повторно — иначе дубли в отчёте.
  const doneSet = new Set((run.done_user_ids || []).map(Number));
  if (resumed) {
    const { rows: withProposals } = await db.getQuery()(
      'SELECT DISTINCT user_id FROM contact_parse_proposals WHERE run_id = $1',
      [runId]
    );
    for (const r of withProposals) doneSet.add(Number(r.user_id));
  }
  const userIds = allUserIds.filter((id) => !doneSet.has(id));
  await bumpRun(runId, {
    status: 'running',
    ...(resumed ? {} : { started_at: new Date().toISOString() }),
    total: allUserIds.length,
  });
  if (resumed) {
    logger.info(`[contactParsePropose] run ${runId} resumed: ${allUserIds.length - userIds.length} done, ${userIds.length} left`);
  }

  const agg = {
    propose_website: 0,
    propose_email: 0,
    propose_phone: 0,
    propose_comment: 0,
    propose_site_tag: 0,
    draft_other_org: 0,
    email_unreachable: 0,
    propose_remove_email: 0,
    propose_remove_phone: 0,
    ok: 0,
    ok_soft: 0,
    site_search: 0,
  };
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let proposalsCount = 0;
  const errors = [];
  if (resumed) {
    for (const [k, v] of Object.entries(run.stats || {})) {
      if (typeof v === 'number') agg[k] = v;
    }
    processed = allUserIds.length - userIds.length;
    succeeded = Number(run.succeeded) || 0;
    failed = Number(run.failed) || 0;
    skipped = Number(run.skipped) || 0;
    const { rows: cnt } = await db.getQuery()(
      'SELECT COUNT(*)::int AS n FROM contact_parse_proposals WHERE run_id = $1',
      [runId]
    );
    proposalsCount = Number(cnt[0]?.n) || 0;
    try {
      errors.push(...(JSON.parse(run.error_summary || '[]') || []));
    } catch {
      // error_summary не JSON — начинаем список заново
    }
  }

  const concurrency = Math.max(1, Math.min(
    userIds.length || 1,
    Number(run.mode === 'ai' ? settings.ai_concurrency : settings.job_concurrency) || 1
  ));
  let nextIndex = 0;
  let cancelled = false;

  const processOne = async (uid) => {
    try {
      const r = run.mode === 'ai'
        ? await processOneUserAi(runId, uid)
        : await processOneUser(runId, uid, settings);
      processed += 1;
      if (r.skipped) {
        skipped += 1;
      } else {
        succeeded += 1;
        proposalsCount += r.written || 0;
        for (const [k, v] of Object.entries(r.stats || {})) {
          if (agg[k] != null) agg[k] += Number(v) || 0;
          else if (k.startsWith('ai_') || k === 'propose_remove_website') agg[k] = Number(v) || 0;
        }
      }
    } catch (e) {
      processed += 1;
      failed += 1;
      errors.push({ user_id: uid, error: e.message || String(e) });
      logger.warn(`[contactParsePropose] user ${uid}: ${e.message}`);
    }
    await db.getQuery()(
      'UPDATE contact_parse_runs SET done_user_ids = array_append(done_user_ids, $2) WHERE id = $1',
      [runId, uid]
    ).catch((e) => logger.warn(`[contactParsePropose] run ${runId} done_user_ids: ${e.message}`));
    await bumpRun(runId, {
      processed,
      succeeded,
      failed,
      skipped,
      proposals_count: proposalsCount,
      stats_merge: agg,
    });
  };

  const worker = async () => {
    while (!cancelled && nextIndex < userIds.length) {
      const { rows: stRows } = await db.getQuery()(
        'SELECT status FROM contact_parse_runs WHERE id = $1',
        [runId]
      );
      if (stRows[0]?.status === 'cancelled') {
        cancelled = true;
        return;
      }
      const uid = userIds[nextIndex];
      nextIndex += 1;
      await processOne(uid);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (cancelled) {
    await bumpRun(runId, {
      finished_at: new Date().toISOString(),
      processed,
      succeeded,
      failed,
      skipped,
      proposals_count: proposalsCount,
      stats_merge: agg,
    });
    return;
  }

  const { rows: finalRows } = await db.getQuery()(
    'SELECT status FROM contact_parse_runs WHERE id = $1',
    [runId]
  );
  if (finalRows[0]?.status === 'cancelled') return;

  await bumpRun(runId, {
    status: failed && !succeeded ? 'failed' : 'done',
    finished_at: new Date().toISOString(),
    processed,
    succeeded,
    failed,
    skipped,
    proposals_count: proposalsCount,
    error_summary: errors.length ? JSON.stringify(errors.slice(0, 20)) : null,
    stats_merge: agg,
  });
}

function enqueueRun(runId, mode = 'legacy') {
  const key = mode === 'ai' ? 'ai' : 'legacy';
  runChains[key] = runChains[key]
    .then(() => executeRun(runId))
    .catch((e) => logger.error(`[contactParsePropose] run ${runId}: ${e.message}`));
  return runChains[key];
}

/** После перезапуска сервера: незавершённые прогоны — в очередь своего режима по порядку. */
async function resumeInterruptedRuns() {
  const { rows } = await db.getQuery()(
    `SELECT id, mode FROM contact_parse_runs
     WHERE status IN ('pending', 'running') ORDER BY id ASC`
  );
  for (const row of rows) enqueueRun(row.id, row.mode);
  return rows.length;
}

function initialize() {
  resumeInterruptedRuns()
    .then((count) => {
      if (count) logger.info(`[contactParsePropose] resumed runs: ${count}`);
    })
    .catch((e) => logger.warn(`[contactParsePropose] initialize: ${e.message}`));
}

async function startRunForUserIds(userIds, { requestedBy = null, trigger = 'manual', mode = 'legacy' } = {}) {
  const runMode = mode === 'ai' ? 'ai' : 'legacy';
  const ids = [...new Set((userIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) {
    const err = new Error('Нужен хотя бы один user_id');
    err.status = 400;
    throw err;
  }
  const { rows } = await db.getQuery()(
    `INSERT INTO contact_parse_runs
       (status, trigger, requested_by, user_ids, total, keep_raw, mode)
     VALUES ('pending', $1, $2, $3::int[], $4, 'off', $5)
     RETURNING *`,
    [
      trigger,
      requestedBy,
      ids,
      ids.length,
      runMode,
    ]
  );
  const run = rows[0];
  enqueueRun(run.id, runMode);
  return run;
}

async function getRun(runId) {
  const { rows } = await db.getQuery()(
    'SELECT * FROM contact_parse_runs WHERE id = $1',
    [Number(runId)]
  );
  return rows[0] || null;
}

async function listRuns({ limit = 20 } = {}) {
  const { rows } = await db.getQuery()(
    `SELECT * FROM contact_parse_runs ORDER BY id DESC LIMIT $1`,
    [Math.min(100, Math.max(1, Number(limit) || 20))]
  );
  return rows;
}

function buildProposalWhere({
  runId = null,
  status = 'pending',
  userId = null,
  verdict = null,
  field = null,
  source = null,
} = {}) {
  const where = [];
  const params = [];
  let i = 1;
  if (runId) {
    where.push(`run_id = $${i++}`);
    params.push(Number(runId));
  }
  if (status && status !== 'all') {
    where.push(`status = $${i++}`);
    params.push(String(status));
  }
  if (userId) {
    where.push(`user_id = $${i++}`);
    params.push(Number(userId));
  }
  if (verdict) {
    where.push(`verdict = $${i++}`);
    params.push(String(verdict));
  } else {
    // Чужие почты не в основной таблице; явный фильтр verdict=draft_other_org всё ещё покажет.
    where.push(`verdict <> 'draft_other_org'`);
  }
  if (field) {
    where.push(`field = $${i++}`);
    params.push(String(field));
  }
  if (source) {
    where.push(`source = $${i++}`);
    params.push(String(source));
  }
  return {
    sqlWhere: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
    nextIndex: i,
  };
}

async function listProposals({
  runId = null,
  status = 'pending',
  userId = null,
  verdict = null,
  field = null,
  source = null,
  limit = 50,
  offset = 0,
} = {}) {
  const { sqlWhere, params, nextIndex } = buildProposalWhere({
    runId, status, userId, verdict, field, source,
  });
  let i = nextIndex;
  const pageParams = [...params];
  pageParams.push(Math.min(200, Math.max(1, Number(limit) || 50)));
  pageParams.push(Math.max(0, Number(offset) || 0));
  const { rows } = await db.getQuery()(
    `SELECT * FROM contact_parse_proposals
     ${sqlWhere}
     ORDER BY id DESC
     LIMIT $${i++} OFFSET $${i}`,
    pageParams
  );
  const { rows: cRows } = await db.getQuery()(
    `SELECT COUNT(*)::int AS c FROM contact_parse_proposals ${sqlWhere}`,
    params
  );
  const contacts = await loadContactSnapshotsForUserIds(rows.map((r) => r.user_id));
  return { items: rows, total: cRows[0]?.c || 0, contacts };
}

async function listProposalIds(filter = {}) {
  const { sqlWhere, params } = buildProposalWhere(filter);
  const { rows } = await db.getQuery()(
    `SELECT id FROM contact_parse_proposals ${sqlWhere} ORDER BY id DESC LIMIT 10000`,
    params
  );
  return rows.map((r) => Number(r.id)).filter((id) => id > 0);
}

function normWebsite(raw) {
  return normalizeWebsiteUrl(raw) || '';
}

function emailsFingerprint(list) {
  return filterCorporateEmails(list || []).slice().sort().join('|');
}

async function loadCurrentContactSnapshot(userId) {
  const row = await loadContactRow(userId);
  return {
    website: row.website || null,
    emails: row.emails || [],
    primaryEmail: row.primary_email || null,
    emailsFp: emailsFingerprint(row.emails),
    phones: row.phones || [],
    primaryPhone: row.primary_phone || null,
    phonesFp: phonesFingerprint(row.phones),
    comment: String(row.comment || '').trim(),
  };
}

/**
 * Устарело только если из карточки пропало то, что было в before.
 * Добавления (в т.ч. соседние Accept в той же пачке) — не stale.
 */
function baselineMissingFromCurrent(beforeList, currentList, keyFn) {
  const cur = new Set((currentList || []).map((v) => keyFn(v)).filter(Boolean));
  for (const raw of beforeList || []) {
    const key = keyFn(raw);
    if (key && !cur.has(key)) return true;
  }
  return false;
}

function isStale(proposal, snap) {
  const before = proposal.before_json || {};
  const verdict = proposal.verdict;
  if (verdict === 'propose_website' || (verdict === 'review_identity' && proposal.field === 'identity')) {
    const beforeSite = normWebsite(before.website);
    const cur = normWebsite(snap.website);
    if (beforeSite !== cur) return true;
  }
  if (verdict === 'propose_email') {
    if (baselineMissingFromCurrent(
      filterCorporateEmails(before.emails || []),
      filterCorporateEmails(snap.emails || []),
      (e) => String(e || '').trim().toLowerCase()
    )) return true;
    if (
      proposal.after_json?.make_primary
      && !before.primary_removable
      && String(before.primary || '').trim().toLowerCase()
        !== String(snap.primaryEmail || '').trim().toLowerCase()
    ) return true;
  }
  if (verdict === 'propose_phone') {
    if (baselineMissingFromCurrent(before.phones || [], snap.phones || [], phoneKey)) return true;
    if (
      proposal.after_json?.make_primary
      && !before.primary_removable
      && phoneKey(before.primary) !== phoneKey(snap.primaryPhone)
    ) return true;
  }
  if (verdict === 'propose_comment' || proposal.field === 'comment') {
    const beforeComment = String(before.comment ?? '').trim();
    if (beforeComment !== String(snap.comment ?? '').trim()) return true;
  }
  if (verdict === 'propose_site_tag') {
    // stale считается отдельно по текущему тегу в apply
  }
  return false;
}

async function appendManualReviewCommentLine(userId, line) {
  const uid = Number(userId);
  const note = String(line || '').trim();
  if (!Number.isInteger(uid) || uid <= 0 || !note) return false;
  const row = await loadContactRow(uid);
  const cur = String(row.comment || '').trim();
  if (cur.includes(note)) return false;
  const next = cur ? `${cur}\n${note}` : note;
  const encryptionKey = getEncryptionKey();
  await userContactFilesService.updateContactExtras(uid, { comment: next }, encryptionKey);
  return true;
}

/**
 * Если канал уже у другого контакта — тег «Ручная проверка» на оба + строка в comment.
 * @returns {Promise<null|{ ok:false, error:string, owner_user_id:number|null, tagged:boolean, noted:boolean }>}
 */
async function markManualReviewIfIdentityTaken(targetUserId, provider, value, writeError) {
  const availability = await identityService.assertIdentityAvailable(provider, value, targetUserId);
  if (availability.available) return null;
  const ownerUserId = availability.userId != null ? Number(availability.userId) : null;
  const target = Number(targetUserId);
  const channel = provider === 'phone' ? 'телефон' : 'почта';
  const displayValue = String(value || '').trim();
  let tagged = false;
  let noted = false;
  try {
    const r = await contactSiteParserService.tagManualReviewOnIdentityConflict(
      target,
      ownerUserId
    );
    tagged = Boolean(r?.tagged);
  } catch (e) {
    logger.warn(`[contactParsePropose] manual review tag: ${e.message}`);
  }
  try {
    if (ownerUserId && ownerUserId !== target) {
      const lineTarget = `[Ручная проверка] ${channel} ${displayValue} совпадает с контактом #${ownerUserId}`;
      const lineOwner = `[Ручная проверка] ${channel} ${displayValue} совпадает с контактом #${target}`;
      const a = await appendManualReviewCommentLine(target, lineTarget);
      const b = await appendManualReviewCommentLine(ownerUserId, lineOwner);
      noted = a || b;
    }
  } catch (e) {
    logger.warn(`[contactParsePropose] manual review comment: ${e.message}`);
  }
  return {
    ok: false,
    error: 'identity_taken',
    owner_user_id: ownerUserId,
    tagged,
    noted,
    value: displayValue,
    detail: writeError || availability.error || null,
  };
}

async function applyProposalToCrm(proposal, { forceIdentity = false } = {}) {
  const userId = Number(proposal.user_id);
  const after = proposal.after_json || {};
  const verdict = proposal.verdict;

  if (verdict === 'draft_other_org') {
    return { ok: false, error: 'draft_other_org_not_applicable' };
  }
  if (verdict === 'email_unreachable') {
    return { ok: false, error: 'email_unreachable_not_applicable' };
  }

  if (verdict === 'review_identity') {
    if (!forceIdentity) {
      return { ok: false, error: 'review_identity_needs_confirm' };
    }
    // Конфликт имени/ИНН нельзя превращать в тихую запись сайта.
    // Подтверждение означает только «редактор увидел»; сайт потребует нового прогона.
    return { ok: true, acknowledged: true };
  }

  if (verdict === 'propose_remove_website') {
    const host = hostOf(after.website);
    if (!host) return { ok: false, error: 'no_website_in_after' };
    const rows = await identityService.listIdentitiesRaw(userId, 'website');
    let removed = 0;
    for (const hit of rows.filter((r) => hostOf(r.provider_id) === host)) {
      const r = await identityService.deleteContactIdentityRow(userId, hit.id);
      if (!r.success) return { ok: false, error: r.error || 'website_delete_failed' };
      removed += 1;
    }
    const key = getEncryptionKey();
    const extras = (await userContactFilesService.getContactExtrasMapForUserIds([userId], key))[userId] || {};
    if (extras.link && hostOf(extras.link) === host) {
      await userContactFilesService.updateContactExtras(userId, { link: null }, key);
      removed += 1;
    }
    return removed ? { ok: true, removed } : { ok: true, noop: true };
  }

  if (verdict === 'propose_remove_email' || verdict === 'propose_remove_phone') {
    const provider = verdict === 'propose_remove_email' ? 'email' : 'phone';
    const target = String(provider === 'email' ? after.email : after.phone || '').trim();
    if (!target) return { ok: false, error: `no_${provider}_in_after` };
    const rows = await identityService.listIdentitiesRaw(userId, provider);
    const targetKey = provider === 'phone' ? phoneKey(target) : '';
    const hits = rows.filter((r) => {
      const value = String(r.provider_id || '').trim();
      if (provider === 'email') return value.toLowerCase() === target.toLowerCase();
      return value === target || (targetKey && phoneKey(value) === targetKey);
    });
    if (!hits.length) return { ok: true, noop: true };
    for (const hit of hits) {
      const r = await identityService.deleteContactIdentityRow(userId, hit.id);
      if (!r.success) return { ok: false, error: r.error || `${provider}_delete_failed` };
    }
    return { ok: true, removed: hits.length };
  }

  if (verdict === 'propose_website') {
    const site = normWebsite(after.website);
    if (!site) return { ok: false, error: 'no_website_in_after' };
    const r = await identityService.addContactIdentity(userId, 'website', site, {
      makePrimary: after.make_primary !== false,
    });
    if (!r.success) return { ok: false, error: r.error || 'website_write_failed' };
    const evidence = proposal.evidence_json || {};
    const acceptedSite = (evidence.sites || []).find((item) =>
      item.accessible
      && item.ownership === 'confirmed'
      && hostsRelated(hostOf(item.url), hostOf(site))
    );
    if (acceptedSite) {
      try {
        await contactSiteParserService.applySiteAvailabilityTag(
          userId,
          contactSiteParserService.SITE_AVAILABILITY_TAGS.ok
        );
      } catch (e) {
        logger.warn(`[contactParsePropose] site tag after accept: ${e.message}`);
      }
    }
    return { ok: true };
  }

  if (verdict === 'propose_email') {
    const email = String(after.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'no_email_in_after' };
    const makePrimary = Boolean(after.make_primary);
    const r = await identityService.addContactIdentity(userId, 'email', email, { makePrimary });
    if (!r.success) {
      const conflict = await markManualReviewIfIdentityTaken(userId, 'email', email, r.error);
      if (conflict) return conflict;
      return { ok: false, error: r.error || 'email_write_failed' };
    }
    // Предлагаем только SMTP-ok почту → «Почта принимает», но только если она стала основной:
    // рассылка идёт на основной адрес.
    try {
      if (await identityService.getPrimaryIdentityValue(userId, 'email') === email) {
        await contactSiteParserService.applyEmailAvailabilityTag(
          userId,
          contactSiteParserService.EMAIL_AVAILABILITY_TAGS.ok
        );
      }
    } catch (e) {
      logger.warn(`[contactParsePropose] email tag after accept: ${e.message}`);
    }
    return { ok: true, existed: Boolean(r.existed) };
  }

  if (verdict === 'propose_phone') {
    const phone = canonicalizePhone(after.phone);
    if (!phone) return { ok: false, error: 'no_phone_in_after' };
    const makePrimary = Boolean(after.make_primary);
    const r = await identityService.addContactIdentity(userId, 'phone', phone, { makePrimary });
    if (!r.success) {
      const conflict = await markManualReviewIfIdentityTaken(userId, 'phone', phone, r.error);
      if (conflict) return conflict;
      return { ok: false, error: r.error || 'phone_write_failed' };
    }
    return { ok: true, existed: Boolean(r.existed) };
  }

  if (verdict === 'propose_comment') {
    const summary = contactSiteParserService.sanitizeSummary(after.comment);
    if (!summary) return { ok: false, error: 'empty_comment' };
    const row = await loadContactRow(userId);
    const merged = after.mode === 'replace_parser_summary_block'
      ? mergeParserSummaryComment(row.comment, summary)
      : contactSiteParserService.mergeAutoEnrichComment(row.comment, summary, null);
    const encryptionKey = getEncryptionKey();
    await userContactFilesService.updateContactExtras(userId, { comment: merged }, encryptionKey);
    return { ok: true };
  }

  if (verdict === 'propose_site_tag') {
    const tagName = String(after.tag || '').trim();
    if (!tagName) return { ok: false, error: 'empty_tag' };
    const current = await contactSiteParserService.getCurrentSiteAvailabilityTag(userId);
    const beforeTag = proposal.before_json?.tag ?? null;
    if (beforeTag != null && current !== beforeTag && current !== tagName) {
      return { ok: false, error: 'stale' };
    }
    if (current === tagName) return { ok: true, noop: true };
    const applied = await contactSiteParserService.applySiteAvailabilityTag(userId, tagName);
    if (!applied.tag) return { ok: false, error: 'tag_apply_failed' };
    return { ok: true };
  }

  return { ok: false, error: `unsupported_verdict:${verdict}` };
}

async function markProposal(id, status, decidedBy, evidencePatch = null) {
  if (evidencePatch && typeof evidencePatch === 'object') {
    await db.getQuery()(
      `UPDATE contact_parse_proposals
       SET status = $2,
           decided_at = NOW(),
           decided_by = $3,
           evidence_json = COALESCE(evidence_json, '{}'::jsonb) || $4::jsonb
       WHERE id = $1`,
      [id, status, decidedBy || null, JSON.stringify(evidencePatch)]
    );
    return;
  }
  await db.getQuery()(
    `UPDATE contact_parse_proposals
     SET status = $2, decided_at = NOW(), decided_by = $3
     WHERE id = $1`,
    [id, status, decidedBy || null]
  );
}

/**
 * @param {number[]} ids
 * @param {{ action: 'accept'|'reject', forceIdentity?: boolean, decidedBy?: number }} opts
 */
async function decideProposals(ids, opts = {}) {
  const action = opts.action === 'reject' ? 'reject' : 'accept';
  const decidedBy = opts.decidedBy || null;
  const forceIdentity = Boolean(opts.forceIdentity);
  const uniqueIds = [...new Set((ids || []).map(Number).filter((id) => id > 0))];
  const results = [];

  for (const id of uniqueIds) {
    const { rows } = await db.getQuery()(
      'SELECT * FROM contact_parse_proposals WHERE id = $1',
      [id]
    );
    const proposal = rows[0];
    if (!proposal) {
      results.push({ id, ok: false, error: 'not_found' });
      continue;
    }
    if (proposal.status === 'accepted' || proposal.status === 'rejected') {
      results.push({ id, ok: true, status: proposal.status, noop: true });
      continue;
    }
    if (proposal.status !== 'pending') {
      results.push({ id, ok: false, error: `bad_status:${proposal.status}`, status: proposal.status });
      continue;
    }

    if (action === 'reject') {
      await markProposal(id, 'rejected', decidedBy);
      results.push({ id, ok: true, status: 'rejected' });
      continue;
    }

    // accept
    if (proposal.verdict === 'draft_other_org') {
      results.push({ id, ok: false, error: 'draft_other_org_not_applicable' });
      continue;
    }
    if (proposal.verdict === 'email_unreachable') {
      results.push({ id, ok: false, error: 'email_unreachable_not_applicable' });
      continue;
    }

    const snap = await loadCurrentContactSnapshot(proposal.user_id);
    if (isStale(proposal, snap)) {
      await markProposal(id, 'stale', decidedBy);
      results.push({ id, ok: false, error: 'stale', status: 'stale' });
      continue;
    }

    // email уже в карточке: без make_primary — noop + обязательный тег OK;
    // с make_primary — не noop, идём в apply (смена основной + тег).
    if (proposal.verdict === 'propose_email') {
      const email = String(proposal.after_json?.email || '').trim().toLowerCase();
      const makePrimary = Boolean(proposal.after_json?.make_primary);
      if (email && snap.emails.includes(email) && !makePrimary) {
        try {
          if (snap.primaryEmail === email) {
            await contactSiteParserService.applyEmailAvailabilityTag(
              proposal.user_id,
              contactSiteParserService.EMAIL_AVAILABILITY_TAGS.ok
            );
          }
        } catch (e) {
          logger.warn(`[contactParsePropose] email tag noop accept: ${e.message}`);
        }
        await markProposal(id, 'accepted', decidedBy);
        results.push({ id, ok: true, status: 'accepted', noop: true });
        continue;
      }
    }
    if (proposal.verdict === 'propose_phone') {
      const phone = canonicalizePhone(proposal.after_json?.phone);
      const makePrimary = Boolean(proposal.after_json?.make_primary);
      const key = phoneKey(phone);
      const already = key && (snap.phones || []).some((p) => phoneKey(p) === key);
      if (phone && already && !makePrimary) {
        await markProposal(id, 'accepted', decidedBy);
        results.push({ id, ok: true, status: 'accepted', noop: true });
        continue;
      }
    }
    if (proposal.verdict === 'propose_website') {
      const site = normWebsite(proposal.after_json?.website);
      if (site && hostsRelated(hostOf(site), hostOf(snap.website))) {
        await markProposal(id, 'accepted', decidedBy);
        results.push({ id, ok: true, status: 'accepted', noop: true });
        continue;
      }
    }

    if (proposal.verdict === 'propose_comment') {
      const afterComment = contactSiteParserService.sanitizeSummary(proposal.after_json?.comment);
      const cur = String(snap.comment || '').trim();
      const merged = proposal.after_json?.mode === 'replace_parser_summary_block'
        ? mergeParserSummaryComment(cur, afterComment)
        : afterComment;
      if (afterComment && cur === merged) {
        await markProposal(id, 'accepted', decidedBy);
        results.push({ id, ok: true, status: 'accepted', noop: true });
        continue;
      }
    }

    if (proposal.verdict === 'propose_site_tag') {
      const tagName = String(proposal.after_json?.tag || '').trim();
      const current = await contactSiteParserService.getCurrentSiteAvailabilityTag(proposal.user_id);
      if (tagName && current === tagName) {
        await markProposal(id, 'accepted', decidedBy);
        results.push({ id, ok: true, status: 'accepted', noop: true });
        continue;
      }
    }

    const applied = await applyProposalToCrm(proposal, { forceIdentity });
    if (!applied.ok) {
      if (applied.error === 'stale') {
        await markProposal(id, 'stale', decidedBy);
        results.push({ id, ok: false, error: 'stale', status: 'stale' });
        continue;
      }
      // Занятый телефон/почта: тег + comment на оба, предложение снимаем с «ожидает».
      if (applied.error === 'identity_taken') {
        await markProposal(id, 'rejected', decidedBy, {
          identity_conflict: {
            owner_user_id: applied.owner_user_id || null,
            value: applied.value || null,
            tagged: Boolean(applied.tagged),
            noted: Boolean(applied.noted),
          },
        });
        results.push({
          id,
          ok: false,
          error: 'identity_taken',
          status: 'rejected',
          owner_user_id: applied.owner_user_id || null,
          tagged: Boolean(applied.tagged),
          noted: Boolean(applied.noted),
        });
        continue;
      }
      results.push({ id, ok: false, error: applied.error });
      continue;
    }
    await markProposal(id, 'accepted', decidedBy);
    results.push({ id, ok: true, status: 'accepted', existed: applied.existed || false });
  }

  const accepted = results.filter((r) => r.ok && r.status === 'accepted').length;
  const rejected = results.filter((r) => r.ok && r.status === 'rejected').length;
  const failed = results.filter((r) => !r.ok).length;
  return { results, accepted, rejected, failed };
}

async function getMetrics() {
  const q = db.getQuery();
  const { rows: byStatus } = await q(
    `SELECT status, COUNT(*)::int AS c
     FROM contact_parse_proposals GROUP BY status ORDER BY status`
  );
  const { rows: byVerdict } = await q(
    `SELECT verdict, COUNT(*)::int AS c
     FROM contact_parse_proposals
     WHERE status = 'pending'
     GROUP BY verdict ORDER BY verdict`
  );
  const { rows: runs } = await q(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'done')::int AS done,
            COUNT(*) FILTER (WHERE status = 'running')::int AS running,
            COALESCE(SUM(proposals_count), 0)::int AS proposals_written
     FROM contact_parse_runs`
  );
  return {
    proposals_by_status: Object.fromEntries(byStatus.map((r) => [r.status, r.c])),
    pending_by_verdict: Object.fromEntries(byVerdict.map((r) => [r.verdict, r.c])),
    runs: runs[0] || {},
  };
}

module.exports = {
  initialize,
  resumeInterruptedRuns,
  startRunForUserIds,
  getRun,
  listRuns,
  cancelRun,
  deleteRun,
  listProposals,
  listProposalIds,
  decideProposals,
  getMetrics,
  processOneUser,
  buildProposalsForContact,
  hostOf,
  hostsRelated,
  isAggregatorHost,
  isAggregatorUrl,
};
