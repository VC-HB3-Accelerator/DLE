/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Dry-run аудит сайт ↔ корп. email:
 * JSONL → crawl → results JSONL (+ drafts). НЕ пишет в CRM.
 * По умолчанию только строки с ≥1 корп. email (--allow-no-corp-email выкл. фильтр).
 *
 *   yarn site-audit:run --limit 20
 *   yarn site-audit:run --delay-ms 2000 --daily-limit 2000
 *   yarn site-audit:run --resume          # дописать, пропустив уже сделанных
 *   yarn site-audit:run --fresh           # начать output заново
 *   yarn site-audit:run --quarantine      # писать plaintext в quarantine (по умолч. выкл. на full)
 *
 * Дефолты full: delay 3000ms + jitter, daily-limit 1500 (Europe/Moscow), resume on, quarantine off.
 * IP: один поток, пауза между контактами, backoff при 403/429 — не жечь репутацию VDS IP.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { crawlSite } = require('../services/siteCrawlerService');
const {
  AUDIT_ALLOW_KEYWORDS,
  extractInnsFromText,
  extractTokensFromCrmText,
  findTokenHits,
  findInnEvidence,
  filterCorporateEmails,
  domainMatchesSite,
  scoreSiteLink,
  classifyInnSignal,
  classifySiteCrmMismatch,
  buildImportDraftContact,
  buildDealerPartnerDrafts,
  partitionEmailsBySiteDomain,
  normalizeWebsiteUrl,
} = require('../utils/siteEmailAuditLib');
const {
  normalizeEmailCandidate,
  extractEmailsFromText,
} = require('../utils/extractContactChannels');

function parseArgs(argv) {
  const result = {};
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      result[key] = next;
      i += 1;
    } else {
      result[key] = 'true';
    }
  }
  return result;
}

function defaultRoot() {
  return path.resolve(__dirname, '../data/site-email-audit');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Пауза с джиттером 0.7…1.5× — меньше «машинный» ритм для антиботов. */
function sleepWithJitter(baseMs) {
  const base = Math.max(0, Number(baseMs) || 0);
  if (base <= 0) return Promise.resolve();
  const factor = 0.7 + Math.random() * 0.8;
  return sleep(Math.round(base * factor));
}

function crawlLooksBlocked(crawl) {
  const errors = crawl?.errors || [];
  if (!errors.length) return false;
  return errors.some((e) => /403|429|401|cloudflare|captcha|blocked|forbidden/i.test(String(e.error || '')));
}

function readJsonl(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function writeQuarantinePage(quarantineRoot, userId, page) {
  const text = String(page.text || '');
  const hash = crypto.createHash('sha256').update(`${page.url}\n${text}`, 'utf8').digest('hex').slice(0, 16);
  const dir = path.join(quarantineRoot, String(userId));
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, hash);
  const meta = {
    user_id: userId,
    url: page.url,
    title: page.title || null,
    score: page.score,
    isBlog: Boolean(page.isBlog),
    text_bytes: Buffer.byteLength(text, 'utf8'),
    saved_at: new Date().toISOString(),
  };
  fs.writeFileSync(`${base}.meta.json`, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  fs.writeFileSync(`${base}.txt`, text, 'utf8');
  return `${userId}/${hash}`;
}

function emailsFromCrawl(crawl) {
  const set = new Set();
  for (const e of crawl.emails || []) {
    const n = normalizeEmailCandidate(e);
    if (n) set.add(n);
  }
  const text = crawl.combinedText || '';
  for (const e of extractEmailsFromText(text)) {
    const n = normalizeEmailCandidate(e);
    if (n) set.add(n);
  }
  return filterCorporateEmails([...set]);
}

async function crawlWithRetries(url, options, { retries = 2, delayMs = 1500 } = {}) {
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const crawl = await crawlSite(url, options);
      if (crawl.pageCount > 0 && String(crawl.combinedText || '').trim()) {
        return crawl;
      }
      last = crawl;
    } catch (error) {
      last = {
        startUrl: url,
        pages: [],
        pageCount: 0,
        combinedText: '',
        emails: [],
        phones: [],
        errors: [{ url, error: error.message || String(error) }],
      };
    }
    if (attempt < retries) await sleep(delayMs * (attempt + 1));
  }
  return last || {
    startUrl: url,
    pages: [],
    pageCount: 0,
    combinedText: '',
    emails: [],
    phones: [],
    errors: [{ url, error: 'crawl_failed' }],
  };
}

function classifyCrawlStatus(crawl) {
  if (!crawl || !crawl.pageCount) return 'failed';
  if ((crawl.errors || []).length > 0) return 'partial';
  return 'ok';
}

function auditOne(row, crawl, quarantineRefs) {
  const sourceUrl = normalizeWebsiteUrl(row.website || row.link) || crawl.startUrl;
  const emailsInCrm = filterCorporateEmails(row.emails || []);
  const emailsOnSite = emailsFromCrawl(crawl);
  const crmSet = new Set(emailsInCrm);
  const matched = emailsOnSite.filter((e) => crmSet.has(e));
  const partitioned = partitionEmailsBySiteDomain(emailsOnSite, sourceUrl);
  const sameOrgOnSite = partitioned.sameOrg;
  const dealerOnSite = partitioned.dealerPartner;
  const emailsNewSameOrg = sameOrgOnSite.filter((e) => !crmSet.has(e));
  const emailsNewDealer = dealerOnSite.filter((e) => !crmSet.has(e));
  // кандидаты к ТЕКУЩЕЙ карточке — только same_org
  const newCandidates = emailsNewSameOrg;
  const rejected = [];

  const innsFromCrm = Array.isArray(row.inns_from_crm) && row.inns_from_crm.length
    ? row.inns_from_crm.map(String)
    : extractInnsFromText(`${row.name || ''}\n${row.comment || ''}`);

  const siteText = crawl.combinedText || '';
  const innsOnSite = extractInnsFromText(siteText);
  const siteHasInn = innsOnSite.length > 0;
  const innMatchedCrm = innsFromCrm.some((inn) => innsOnSite.includes(inn));
  // backward-compatible alias в JSON: совпадение CRM↔сайт
  const innFoundOnSite = innMatchedCrm;

  const nameTokens = extractTokensFromCrmText(row.name || '');
  const commentTokens = extractTokensFromCrmText(row.comment || '');
  // не дублировать ИНН в comment tokens как обычные
  const commentTokensNoInn = commentTokens.filter((t) => !/^\d{10}$|^\d{12}$/.test(t));

  const nameHit = findTokenHits(siteText, nameTokens);
  const commentHit = findTokenHits(siteText, commentTokensNoInn);
  const innEvidence = findInnEvidence(siteText, innsOnSite);

  // weak_link: same_org без identity — редко; дилеров не режектим, уводим в drafts
  for (const email of emailsNewSameOrg) {
    const identityOk = nameHit.hits.length > 0 || commentHit.hits.length > 0 || innMatchedCrm
      || domainMatchesSite(email, sourceUrl);
    if (!identityOk && !siteHasInn) {
      rejected.push({ email, reason: 'weak_link' });
    }
  }
  const rejectedSet = new Set(rejected.map((r) => r.email));
  const newCandidatesFiltered = newCandidates.filter((e) => !rejectedSet.has(e));

  const score = scoreSiteLink({
    innMatchedCrm,
    siteHasInn,
    nameHits: nameHit.hits,
    commentHits: commentHit.hits,
    emailsOnSite: sameOrgOnSite,
    siteUrl: sourceUrl,
  });

  const innSignal = classifyInnSignal({
    innMatchedCrm,
    siteHasInn,
    nameHits: nameHit.hits,
    commentHits: commentHit.hits,
    emailsOnSite: sameOrgOnSite,
    siteUrl: sourceUrl,
  });

  const crawlStatus = classifyCrawlStatus(crawl);
  const mismatchReasons = classifySiteCrmMismatch({
    crawlStatus,
    score,
    nameTokens,
    nameHits: nameHit.hits,
    commentHits: commentHit.hits,
    innsFromCrm,
    innsOnSite,
    innMatchedCrm,
    emailsOnSite: sameOrgOnSite,
    emailsMatched: matched,
  });

  const draftRows = [];
  if (mismatchReasons) {
    const mismatchDraft = buildImportDraftContact({
      sourceUserId: row.user_id,
      sourceUrl,
      crmName: row.name || null,
      crawl,
      emailsOnSite: sameOrgOnSite.length ? sameOrgOnSite : emailsOnSite,
      innsOnSite,
      mismatchReasons,
      score,
      draftKind: 'mismatch',
    });
    if (mismatchDraft) draftRows.push(mismatchDraft);
  }
  if ((crawlStatus === 'ok' || crawlStatus === 'partial') && emailsNewDealer.length) {
    draftRows.push(...buildDealerPartnerDrafts({
      sourceUserId: row.user_id,
      foundOnUrl: sourceUrl,
      crmName: row.name || null,
      dealerEmails: emailsNewDealer,
      score,
    }));
  }

  const pageErrors = (crawl.errors || []).map((e) => ({
    url: e.url,
    code: String(e.error || 'error').slice(0, 200),
  }));

  return {
    user_id: row.user_id,
    source_url: sourceUrl,
    crawl_status: crawlStatus,
    pages_ok: crawl.pageCount || 0,
    pages_failed: pageErrors.length,
    page_errors: pageErrors.slice(0, 20),
    emails_in_crm: emailsInCrm,
    emails_on_site: emailsOnSite,
    emails_on_site_tagged: partitioned.tagged,
    emails_matched: matched,
    emails_new_candidates: newCandidatesFiltered,
    emails_new_same_org: newCandidatesFiltered,
    emails_new_dealer_partner: emailsNewDealer,
    emails_rejected: rejected.slice(0, 30),
    inns_from_crm: innsFromCrm,
    inns_on_site: innsOnSite,
    site_has_inn: siteHasInn,
    inn_found_on_site: innFoundOnSite,
    inn_matched_crm: innMatchedCrm,
    inn_signal: innSignal,
    name_tokens_hit: nameHit.hits,
    comment_tokens_hit: commentHit.hits,
    score,
    mismatch_reasons: mismatchReasons || [],
    suggested_action: draftRows.length ? 'draft_new_contact' : 'keep',
    import_draft: draftRows.length > 0,
    import_drafts_count: draftRows.length,
    evidence: [...nameHit.evidence, ...commentHit.evidence, ...innEvidence].slice(0, 12),
    quarantine_refs: quarantineRefs,
    ran_at: new Date().toISOString(),
    _import_draft_rows: draftRows,
  };
}

function moscowDayKey(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function loadProcessedUserIds(filePath) {
  const set = new Set();
  if (!fs.existsSync(filePath)) return set;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      const id = Number(row.user_id);
      if (id > 0) set.add(id);
    } catch {
      // skip broken line
    }
  }
  return set;
}

function readState(statePath) {
  try {
    if (!fs.existsSync(statePath)) return null;
    return JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = `${statePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, statePath);
}

async function main() {
  const args = parseArgs(process.argv);
  const root = path.resolve(args.root || process.env.SITE_AUDIT_ROOT || defaultRoot());
  const inputPath = path.resolve(
    args.input || process.env.SITE_AUDIT_INPUT || path.join(root, 'input/contacts_site_audit_input.jsonl')
  );
  const limit = args.limit ? Number(args.limit) : null;
  const offset = args.offset ? Number(args.offset) : 0;
  const isPilot = Number.isFinite(limit) && limit > 0 && limit <= 20;
  const outName = isPilot ? 'pilot20_results.jsonl' : 'full_results.jsonl';
  const draftsName = isPilot ? 'pilot20_import_drafts.jsonl' : 'contact_import_drafts.jsonl';
  const outPath = path.resolve(args.out || path.join(root, 'output', outName));
  const draftsPath = path.resolve(args.drafts || path.join(root, 'output', draftsName));
  const quarantineRoot = path.join(root, 'quarantine');
  const statePath = path.resolve(
    args.state || path.join(root, 'logs', isPilot ? 'pilot_run_state.json' : 'full_run_state.json')
  );
  const retries = args.retries ? Number(args.retries) : 2;

  const delayMs = Number(
    args['delay-ms'] || process.env.SITE_AUDIT_DELAY_MS || (isPilot ? 0 : 3000)
  );
  const dailyLimit = Number(
    args['daily-limit'] || process.env.SITE_AUDIT_DAILY_LIMIT || (isPilot ? 0 : 1500)
  );
  const fresh = args.fresh === 'true' || args.fresh === true;
  // resume по умолчанию для full; для pilot — нет; --fresh отключает
  const resume = !fresh && (
    args.resume === 'true'
    || args.resume === true
    || (!isPilot && args.resume !== 'false' && args['no-resume'] !== 'true')
  );
  // quarantine: pilot on, full off (диск); --quarantine / --no-quarantine
  let writeQuarantine = isPilot;
  if (args.quarantine === 'true' || args.quarantine === true) writeQuarantine = true;
  if (args['no-quarantine'] === 'true' || args.quarantine === 'false') writeQuarantine = false;

  if (!fs.existsSync(inputPath)) {
    console.error(`Нет входного файла: ${inputPath}`);
    process.exit(1);
  }

  let rows = readJsonl(inputPath);
  const allowNoCorp = args['allow-no-corp-email'] === 'true' || args['allow-no-corp-email'] === true;
  if (!allowNoCorp) {
    const before = rows.length;
    rows = rows.filter((row) => filterCorporateEmails(row.emails || []).length > 0);
    console.log(`Фильтр корп. email: ${rows.length}/${before} (остальные skip; --allow-no-corp-email чтобы выкл.)`);
  }
  if (offset > 0) rows = rows.slice(offset);
  if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(path.dirname(draftsPath), { recursive: true });
  fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
  if (writeQuarantine) fs.mkdirSync(quarantineRoot, { recursive: true });

  const processed = resume ? loadProcessedUserIds(outPath) : new Set();
  if (fresh) {
    for (const p of [outPath, draftsPath]) {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    processed.clear();
  }

  const prevState = readState(statePath) || {};
  const today = moscowDayKey();
  let processedToday = (prevState.day === today && Number(prevState.processed_today))
    ? Number(prevState.processed_today)
    : 0;

  const fileMode = resume && fs.existsSync(outPath) && !fresh ? 'a' : 'w';
  const draftsMode = resume && fs.existsSync(draftsPath) && !fresh ? 'a' : 'w';

  console.log(`Input: ${inputPath}`);
  console.log(`Contacts in batch: ${rows.length}`);
  console.log(`Already done (resume skip): ${processed.size}`);
  console.log(`Out: ${outPath} (mode=${fileMode})`);
  console.log(`Drafts: ${draftsPath} (mode=${draftsMode})`);
  console.log(`State: ${statePath}`);
  console.log(`Quarantine: ${writeQuarantine ? quarantineRoot : 'OFF'}`);
  console.log(`Delay: ${delayMs}ms | Daily limit: ${dailyLimit || '∞'} (Moscow day=${today}, today=${processedToday})`);
  console.log('CRM write: DISABLED (dry-run)');
  console.log('');

  if (dailyLimit > 0 && processedToday >= dailyLimit) {
    console.log(`Дневной лимит ${dailyLimit} уже исчерпан за ${today}. Запустите завтра (resume).`);
    process.exit(0);
  }

  const crawlOpts = {
    maxPages: args['max-pages'] ? Number(args['max-pages']) : 5,
    maxBlogPages: 1,
    allowPathKeywords: AUDIT_ALLOW_KEYWORDS,
    fetchTimeoutMs: args.timeout ? Number(args.timeout) : 12000,
    maxBodyBytes: 512 * 1024,
    maxEmails: 30,
    maxPhones: 10,
  };

  const outFd = fs.openSync(outPath, fileMode);
  const draftsFd = fs.openSync(draftsPath, draftsMode);
  const stats = {
    ok: 0,
    partial: 0,
    failed: 0,
    strong: 0,
    medium: 0,
    weak: 0,
    none: 0,
    new_candidates: 0,
    new_same_org: 0,
    new_dealer_partner: 0,
    import_drafts: 0,
    skipped_resume: 0,
    stopped_daily_limit: false,
    stopped_signal: false,
  };

  let stopping = false;
  const onSignal = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nПолучен ${sig}: завершаю текущего клиента и сохраняю state (resume)...`);
  };
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.on('SIGTERM', () => onSignal('SIGTERM'));

  const persistState = (extra = {}) => {
    writeState(statePath, {
      day: today,
      processed_today: processedToday,
      daily_limit: dailyLimit,
      delay_ms: delayMs,
      out: outPath,
      drafts: draftsPath,
      processed_total_in_file: processed.size,
      updated_at: new Date().toISOString(),
      ...extra,
    });
  };

  let ranInSession = 0;
  let blockStreak = 0;
  try {
    for (let i = 0; i < rows.length; i += 1) {
      if (stopping) {
        stats.stopped_signal = true;
        break;
      }
      if (dailyLimit > 0 && processedToday >= dailyLimit) {
        stats.stopped_daily_limit = true;
        console.log(`\nДневной лимит ${dailyLimit} достигнут (${today}). Остаток — resume завтра.`);
        break;
      }

      const row = rows[i];
      const uid = Number(row.user_id);
      if (processed.has(uid)) {
        stats.skipped_resume += 1;
        continue;
      }

      const sourceUrl = normalizeWebsiteUrl(row.website || row.link);
      process.stdout.write(
        `[${i + 1}/${rows.length}] day=${processedToday + 1}/${dailyLimit || '∞'} ` +
        `user=${uid} ${sourceUrl || 'NO_URL'} … `
      );

      let result;
      if (!sourceUrl) {
        result = {
          user_id: uid,
          source_url: null,
          crawl_status: 'skipped_no_source',
          pages_ok: 0,
          pages_failed: 0,
          page_errors: [],
          emails_in_crm: filterCorporateEmails(row.emails || []),
          emails_on_site: [],
          emails_on_site_tagged: [],
          emails_matched: [],
          emails_new_candidates: [],
          emails_new_same_org: [],
          emails_new_dealer_partner: [],
          emails_rejected: [],
          inns_from_crm: row.inns_from_crm || [],
          inns_on_site: [],
          site_has_inn: false,
          inn_found_on_site: false,
          inn_matched_crm: false,
          inn_signal: 'none',
          name_tokens_hit: [],
          comment_tokens_hit: [],
          score: 'none',
          mismatch_reasons: [],
          suggested_action: 'keep',
          import_draft: false,
          import_drafts_count: 0,
          evidence: [],
          quarantine_refs: [],
          ran_at: new Date().toISOString(),
        };
        fs.writeSync(outFd, `${JSON.stringify(result)}\n`);
        stats.failed += 1;
        stats.none += 1;
        console.log('skipped_no_source');
      } else {
        const crawl = await crawlWithRetries(sourceUrl, crawlOpts, { retries });
        if (crawlLooksBlocked(crawl)) {
          blockStreak += 1;
          const coolMs = Math.min(120000, 5000 * blockStreak);
          console.warn(`block-signal streak=${blockStreak}, cooldown ${coolMs}ms`);
          await sleep(coolMs);
        } else if ((crawl.pageCount || 0) > 0) {
          blockStreak = 0;
        }
        const refs = [];
        if (writeQuarantine) {
          for (const page of crawl.pages || []) {
            try {
              refs.push(writeQuarantinePage(quarantineRoot, uid, page));
            } catch (error) {
              console.warn(`quarantine write fail: ${error.message}`);
            }
          }
        }

        result = auditOne(row, crawl, refs);
        const draftRows = result._import_draft_rows || [];
        delete result._import_draft_rows;
        fs.writeSync(outFd, `${JSON.stringify(result)}\n`);
        for (const draftRow of draftRows) {
          fs.writeSync(draftsFd, `${JSON.stringify(draftRow)}\n`);
          stats.import_drafts += 1;
        }

        stats[result.crawl_status] = (stats[result.crawl_status] || 0) + 1;
        stats[result.score] = (stats[result.score] || 0) + 1;
        stats.new_candidates += result.emails_new_candidates.length;
        stats.new_same_org += (result.emails_new_same_org || []).length;
        stats.new_dealer_partner += (result.emails_new_dealer_partner || []).length;
        stats[`inn_${result.inn_signal}`] = (stats[`inn_${result.inn_signal}`] || 0) + 1;
        console.log(
          `${result.crawl_status} pages=${result.pages_ok} score=${result.score} ` +
          `same=${(result.emails_new_same_org || []).length} ` +
          `dealer=${(result.emails_new_dealer_partner || []).length} ` +
          `inn=${result.inn_signal}` +
          (draftRows.length ? ` drafts=${draftRows.length}` : '')
        );
      }

      processed.add(uid);
      processedToday += 1;
      ranInSession += 1;
      if (ranInSession % 10 === 0) {
        persistState({ last_user_id: uid });
      }

      if (delayMs > 0 && i < rows.length - 1 && !stopping) {
        await sleepWithJitter(delayMs);
      }
    }
  } finally {
    try { fs.fsyncSync(outFd); } catch { /* ignore */ }
    try { fs.fsyncSync(draftsFd); } catch { /* ignore */ }
    fs.closeSync(outFd);
    fs.closeSync(draftsFd);
    persistState({
      last_stats: stats,
      session_processed: ranInSession,
    });
  }

  const reachable = (stats.ok || 0) + (stats.partial || 0);
  const doneNow = ranInSession || 1;
  const reachPct = ranInSession ? Math.round((1000 * reachable) / ranInSession) / 10 : 0;

  console.log('\nСессия завершена.');
  console.log('Статистика сессии:', stats);
  console.log(`Обработано в сессии: ${ranInSession}, всего в results: ${processed.size}`);
  console.log(`Доступность ok|partial (сессия): ${reachable}/${ranInSession || 0} (${reachPct}%)`);
  console.log(`Результат: ${outPath}`);
  console.log(`Черновики импорта: ${draftsPath}`);
  console.log(`State: ${statePath}`);
  if (stats.stopped_daily_limit) {
    console.log('Причина остановки: дневной лимит. Завтра: yarn site-audit:run (resume).');
  }
  if (stats.stopped_signal) {
    console.log('Причина остановки: сигнал. Повтор: yarn site-audit:run (resume).');
  }
  if (isPilot && ranInSession) {
    console.log(
      reachPct >= 50
        ? 'Пилот: доступность ≥50% — можно обсуждать full.'
        : 'Пилот: доступность <50% (VPN/сеть?) — разберите page_errors перед full.'
    );
  }
  // silence unused
  void doneNow;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
