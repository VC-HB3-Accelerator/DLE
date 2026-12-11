/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Read-only приёмка прогона enrich_contact.
 *
 * Usage:
 *   node scripts/verify-contact-enrich-run.js --run-id 18
 */

'use strict';

const db = require('../db');
const { hostOf, hostsRelated, isInnDisguisedAsPhone } = require('../utils/contactParsePipeline');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const value = argv[i];
    if (!value.startsWith('--')) continue;
    const key = value.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function evidenceOf(row) {
  return row.evidence_json && typeof row.evidence_json === 'object'
    ? row.evidence_json
    : {};
}

function confirmedSiteFor(row, targetUrl = null) {
  const evidence = evidenceOf(row);
  const targetHost = hostOf(targetUrl);
  return (evidence.sites || []).find((site) => {
    if (!site.accessible || site.ownership !== 'confirmed') return false;
    if (!targetHost) return true;
    return hostsRelated(hostOf(site.url), targetHost);
  }) || null;
}

function checkProposal(row, rowsForUser) {
  const issues = [];
  const evidence = evidenceOf(row);
  const after = row.after_json || {};

  if (row.source === 'llm') {
    issues.push('LLM source запрещён в pipeline v2');
  }

  if (row.verdict === 'propose_website') {
    const site = confirmedSiteFor(row, after.website);
    if (!site) issues.push('website не подтверждён evidence.sites');
    if (!['inn_on_site', 'crm_email_on_site', 'crm_phone_on_site'].includes(site?.reason)) {
      issues.push(`недопустимая причина website: ${site?.reason || 'нет'}`);
    }
  }

  if (row.verdict === 'propose_email') {
    if (evidence.smtp?.status !== 'valid') {
      issues.push(`email не SMTP-valid: ${evidence.smtp?.status || 'нет probe'}`);
    }
    if (row.source === 'crawl' && !confirmedSiteFor(row, evidence.target_url)) {
      issues.push('crawl-email получен не с confirmed-сайта');
    }
  }

  if (row.verdict === 'propose_phone') {
    const knownInns = [
      ...(Array.isArray(evidence.inns_from_crm) ? evidence.inns_from_crm : []),
      ...(evidence.sites || []).flatMap((site) => site.inns_on_site || []),
    ].filter(Boolean);
    if (isInnDisguisedAsPhone(after.phone, knownInns)) {
      issues.push(`телефон совпадает с ИНН: ${after.phone}`);
    }
    if (row.source === 'crawl' && !confirmedSiteFor(row, evidence.target_url)) {
      issues.push('crawl-phone получен не с confirmed-сайта');
    }
  }

  if (row.verdict === 'propose_comment') {
    if (row.source !== 'parser_summary' || !evidence.deterministic) {
      issues.push('comment должен быть детерминированным parser_summary');
    }
    if (after.mode !== 'replace_parser_summary_block') {
      issues.push('comment не заменяет единый parser block');
    }
  }

  if (row.verdict === 'review_identity') {
    const blindWebsite = rowsForUser.find((item) => item.verdict === 'propose_website');
    if (blindWebsite) issues.push(`при review_identity есть propose_website #${blindWebsite.id}`);
  }

  if (row.verdict === 'propose_email_tag' && !(evidence.probes || []).length) {
    issues.push('тег почты поставлен при отсутствии email в карточке');
  }

  if (
    ['propose_site_tag', 'propose_email_tag', 'email_unreachable'].includes(row.verdict)
    && row.status !== 'accepted'
  ) {
    issues.push('информационная/автоматическая строка должна быть accepted');
  }

  if (
    ['propose_website', 'propose_email', 'propose_phone', 'review_identity'].includes(row.verdict)
    && !Array.isArray(evidence.inns_from_crm)
  ) {
    issues.push('нет inns_from_crm в evidence');
  }

  return issues;
}

async function main() {
  const args = parseArgs(process.argv);
  const runId = Number(args['run-id'] || args.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new Error('Нужен --run-id N');
  }

  const { rows: runRows } = await db.getQuery()(
    'SELECT * FROM contact_parse_runs WHERE id = $1',
    [runId]
  );
  const run = runRows[0];
  if (!run) throw new Error(`Прогон #${runId} не найден`);

  const { rows } = await db.getQuery()(
    'SELECT * FROM contact_parse_proposals WHERE run_id = $1 ORDER BY user_id, id',
    [runId]
  );
  const byUser = new Map();
  for (const row of rows) {
    const uid = Number(row.user_id);
    if (!byUser.has(uid)) byUser.set(uid, []);
    byUser.get(uid).push(row);
  }

  const failures = [];
  const verdicts = {};
  for (const row of rows) {
    verdicts[row.verdict] = (verdicts[row.verdict] || 0) + 1;
    const issues = checkProposal(row, byUser.get(Number(row.user_id)) || []);
    if (issues.length) {
      failures.push({
        proposal_id: Number(row.id),
        user_id: Number(row.user_id),
        verdict: row.verdict,
        issues,
      });
    }
  }

  const usersWithoutComment = [...byUser.entries()]
    .filter(([, items]) => !items.some((row) => row.verdict === 'propose_comment'))
    .map(([userId]) => userId);
  for (const userId of usersWithoutComment) {
    failures.push({
      proposal_id: null,
      user_id: userId,
      verdict: 'propose_comment',
      issues: ['нет обязательного детерминированного самари'],
    });
  }

  const result = {
    ok: failures.length === 0,
    run: {
      id: Number(run.id),
      status: run.status,
      total: Number(run.total),
      processed: Number(run.processed),
      failed: Number(run.failed),
      proposals_count: Number(run.proposals_count),
    },
    contacts_in_report: byUser.size,
    verdicts,
    users_without_comment: usersWithoutComment,
    failures,
  };

  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 2;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await db.close?.();
    } catch {
      // read-only verifier завершится сам
    }
  });
