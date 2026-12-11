/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Батчевое заполнение listing_fresh_at = created_at для show_in_blog и NULL.
 * Куски с отдельным commit — без долгой блокировки всей таблицы (см. инцидент 240).
 *
 *   node scripts/backfillListingFreshAt.js
 *   FEED_FRESH_BACKFILL_BATCH=10000 node scripts/backfillListingFreshAt.js
 */

const db = require('../db');

const BATCH = Math.max(Number(process.env.FEED_FRESH_BACKFILL_BATCH) || 10000, 100);

async function main() {
  const q = db.getQuery();
  let total = 0;
  const started = Date.now();
  for (;;) {
    const { rowCount } = await q(
      `UPDATE admin_pages_simple
       SET listing_fresh_at = created_at
       WHERE id IN (
         SELECT id FROM admin_pages_simple
         WHERE show_in_blog = TRUE AND listing_fresh_at IS NULL
         ORDER BY id
         LIMIT $1
       )`,
      [BATCH]
    );
    const n = rowCount || 0;
    total += n;
    if (n) {
      console.log(`[backfill listing_fresh_at] +${n} (всего ${total})`);
    }
    if (n < BATCH) break;
  }
  const { rows } = await q(
    `SELECT COUNT(*)::int AS pending
     FROM admin_pages_simple
     WHERE show_in_blog = TRUE AND listing_fresh_at IS NULL`
  );
  const pending = Number(rows[0]?.pending) || 0;
  console.log(
    `[backfill listing_fresh_at] готово: заполнены ${total}, осталось NULL=${pending}, `
    + `${Math.round((Date.now() - started) / 1000)}с`
  );
  if (pending > 0) process.exit(2);
}

main().catch((error) => {
  console.error('[backfill listing_fresh_at]', error);
  process.exit(1);
});
