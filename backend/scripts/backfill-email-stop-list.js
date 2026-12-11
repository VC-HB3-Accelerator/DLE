'use strict';

/**
 * Разовая загрузка накопленных отказов рассылок в стоп-лист email.
 * Без --apply только считает. Пример: node scripts/backfill-email-stop-list.js --apply
 */

const db = require('../db');
const emailStopList = require('../services/emailStopListService');

const apply = process.argv.includes('--apply');

(async () => {
  const { rows } = await db.getQuery()(
    `SELECT LOWER(t.recipient_email) AS email, d.error_message AS diagnostic, d.campaign_id
     FROM broadcast_deliveries d
     JOIN broadcast_email_tracking t
       ON t.campaign_id = d.campaign_id
      AND t.recipient_user_id = d.recipient_user_id
     WHERE d.status = 'bounced' AND COALESCE(t.recipient_email, '') <> ''
     UNION ALL
     SELECT LOWER(recipient_email), diagnostic_message, campaign_id
     FROM broadcast_bounce_events
     WHERE COALESCE(recipient_email, '') <> ''`,
    []
  );

  // «Ящика нет» важнее «спама», если по адресу были оба отказа.
  const byEmail = new Map();
  for (const row of rows) {
    const email = emailStopList.normalizeEmail(row.email);
    const reason = emailStopList.stopReasonForBounce(row.diagnostic);
    if (!email || !reason) continue;
    const prev = byEmail.get(email);
    if (!prev || (prev.reason === 'spam_bounce' && reason === 'hard_bounce')) {
      byEmail.set(email, { email, reason, diagnostic: row.diagnostic, campaignId: row.campaign_id });
    }
  }

  const items = [...byEmail.values()];
  const counts = { hard_bounce: 0, spam_bounce: 0 };
  for (const item of items) counts[item.reason] += 1;
  console.log(`[stop-list] адресов: ${items.length}, ящика нет: ${counts.hard_bounce}, спам: ${counts.spam_bounce}`);

  if (!apply) {
    console.log('[stop-list] пробный прогон, для записи добавьте --apply');
    process.exit(0);
  }

  let added = 0;
  let demoted = 0;
  let promoted = 0;
  for (const item of items) {
    const result = await emailStopList.addToStopList(item);
    if (result.added) added += 1;
    for (const d of result.demoted || []) {
      demoted += 1;
      if (d.promotedTo) promoted += 1;
    }
  }
  console.log(`[stop-list] внесено новых: ${added}, снято с основных: ${demoted}, из них назначен другой основной: ${promoted}`);
  process.exit(0);
})().catch((error) => {
  console.error('[stop-list] ошибка:', error);
  process.exit(1);
});
