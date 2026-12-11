/**
 * Backfill contact_search_tokens для всех users.
 *
 *   node scripts/backfill-contact-search-tokens.js
 *   node scripts/backfill-contact-search-tokens.js --batch=200
 *   node scripts/backfill-contact-search-tokens.js --from-id=1000
 */
const db = require('../db');
const contactSearchIndex = require('../services/contactSearchIndexService');

const args = process.argv.slice(2);
const batchArg = args.find((a) => a.startsWith('--batch='));
const fromArg = args.find((a) => a.startsWith('--from-id='));
const BATCH = Math.max(50, Math.min(2000, Number(batchArg?.split('=')[1]) || 300));
let fromId = Math.max(0, Number(fromArg?.split('=')[1]) || 0);

async function main() {
  let done = 0;
  let errors = 0;
  for (;;) {
    const { rows } = await db.getQuery()(
      `SELECT id FROM users WHERE id > $1 ORDER BY id ASC LIMIT $2`,
      [fromId, BATCH]
    );
    if (!rows.length) break;
    for (const row of rows) {
      try {
        await contactSearchIndex.rebuildUser(row.id);
        done += 1;
      } catch (err) {
        errors += 1;
        console.error(`[backfill-contact-search] user ${row.id}: ${err.message}`);
      }
      fromId = row.id;
    }
    console.log(`[backfill-contact-search] +${rows.length} (done=${done}, errors=${errors}, last_id=${fromId})`);
  }
  console.log(`[backfill-contact-search] готово: done=${done}, errors=${errors}, last_id=${fromId}`);
  process.exit(errors ? 1 : 0);
}

main().catch((err) => {
  console.error('[backfill-contact-search]', err);
  process.exit(1);
});
