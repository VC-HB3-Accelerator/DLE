/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Read-only выгрузка контактов с website/link в JSONL для site-email-audit.
 * Только компании с ≥1 корп. email (публичные домены отбрасываются).
 * Не меняет CRM.
 *
 *   yarn site-audit:export
 *   yarn site-audit:export -- --out /app/data/site-email-audit/input/contacts_site_audit_input.jsonl
 *   yarn site-audit:export -- --limit 20
 */

const fs = require('fs');
const path = require('path');
const db = require('../db');
const encryptionUtils = require('../utils/encryptionUtils');
const userContactFilesService = require('../services/userContactFilesService');
const {
  extractInnsFromText,
  normalizeWebsiteUrl,
  filterCorporateEmails,
} = require('../utils/siteEmailAuditLib');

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

function defaultOutPath() {
  return path.resolve(__dirname, '../data/site-email-audit/input/contacts_site_audit_input.jsonl');
}

async function main() {
  const args = parseArgs(process.argv);
  const outPath = path.resolve(args.out || process.env.SITE_AUDIT_INPUT || defaultOutPath());
  const limit = args.limit ? Number(args.limit) : null;

  const key = encryptionUtils.getEncryptionKey();
  const q = db.getQuery();

  // Контакты с website identity
  const { rows: siteRows } = await q(
    `SELECT DISTINCT ui.user_id
     FROM user_identities ui
     WHERE decrypt_text(ui.provider_encrypted, $1) = 'website'
       AND COALESCE(decrypt_text(ui.provider_id_encrypted, $1), '') <> ''
     ORDER BY ui.user_id ASC`,
    [key]
  );

  let userIds = siteRows.map((r) => Number(r.user_id)).filter((id) => id > 0);

  // Также контакты только с link в extras (без website) — подтянем через extras map ниже
  // Сначала грузим extras для всех кандидатов с website; link-only добавим отдельным проходом.
  const { rows: linkOnly } = await q(
    `SELECT id AS user_id
     FROM users
     WHERE link_encrypted IS NOT NULL AND link_encrypted <> ''
       AND NOT EXISTS (
         SELECT 1 FROM user_identities ui
         WHERE ui.user_id = users.id
           AND decrypt_text(ui.provider_encrypted, $1) = 'website'
       )
     ORDER BY id ASC
     LIMIT 50000`,
    [key]
  );
  for (const r of linkOnly) {
    const id = Number(r.user_id);
    if (id > 0 && !userIds.includes(id)) userIds.push(id);
  }
  userIds.sort((a, b) => a - b);

  console.log(`Кандидатов с сайтом/link: ${userIds.length}`);
  if (!userIds.length) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, '', 'utf8');
    console.log(`Пустой файл: ${outPath}`);
    process.exit(0);
  }

  const extrasMap = await userContactFilesService.getContactExtrasMapForUserIds(userIds, key);

  const { rows: nameRows } = await q(
    `SELECT id,
       TRIM(CONCAT(
         COALESCE(decrypt_text(first_name_encrypted, $2), ''),
         ' ',
         COALESCE(decrypt_text(last_name_encrypted, $2), '')
       )) AS name
     FROM users
     WHERE id = ANY($1::int[])`,
    [userIds, key]
  );
  const nameById = new Map(nameRows.map((r) => [Number(r.id), String(r.name || '').trim()]));

  const { rows: idRows } = await q(
    `SELECT user_id,
       decrypt_text(provider_encrypted, $2) AS provider,
       decrypt_text(provider_id_encrypted, $2) AS provider_id,
       COALESCE(is_primary, false) AS is_primary
     FROM user_identities
     WHERE user_id = ANY($1::int[])
       AND decrypt_text(provider_encrypted, $2) IN ('email', 'website')
     ORDER BY user_id ASC, is_primary DESC, id ASC`,
    [userIds, key]
  );

  const byUser = new Map();
  for (const id of userIds) {
    byUser.set(id, { emails: [], websites: [] });
  }
  for (const r of idRows) {
    const uid = Number(r.user_id);
    const bucket = byUser.get(uid);
    if (!bucket) continue;
    const value = String(r.provider_id || '').trim();
    if (!value) continue;
    if (r.provider === 'email') bucket.emails.push(value.toLowerCase());
    if (r.provider === 'website') bucket.websites.push(value);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const fd = fs.openSync(outPath, 'w');
  let written = 0;
  let skippedNoUrl = 0;
  let skippedNoCorpEmail = 0;

  for (const userId of userIds) {
    if (Number.isFinite(limit) && limit > 0 && written >= limit) break;

    const bucket = byUser.get(userId) || { emails: [], websites: [] };
    const extras = extrasMap[userId] || { comment: null, link: null };
    const website = normalizeWebsiteUrl(bucket.websites[0] || extras.link || '');
    if (!website) {
      skippedNoUrl += 1;
      continue;
    }
    const emails = filterCorporateEmails(bucket.emails);
    if (!emails.length) {
      skippedNoCorpEmail += 1;
      continue;
    }
    const name = nameById.get(userId) || '';
    const comment = extras.comment ? String(extras.comment) : '';
    const inns = extractInnsFromText(`${name}\n${comment}`);

    const row = {
      user_id: userId,
      name: name || null,
      comment: comment || null,
      website,
      link: extras.link ? normalizeWebsiteUrl(extras.link) : null,
      emails,
      inns_from_crm: inns,
    };
    fs.writeSync(fd, `${JSON.stringify(row)}\n`);
    written += 1;
  }
  fs.closeSync(fd);

  console.log(
    `Записано: ${written} (только с корп. email), ` +
    `без URL: ${skippedNoUrl}, без корп. email: ${skippedNoCorpEmail}`
  );
  console.log(`Файл: ${outPath}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
