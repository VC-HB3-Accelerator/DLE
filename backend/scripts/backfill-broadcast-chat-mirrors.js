#!/usr/bin/env node
/**
 * Бэкфилл / обновление public-зеркал рассылки в чат карточек.
 * ТЗ: ТЗ/новые/TZ_BROADCAST_CHAT_MIRROR_AND_REPLY.ru.md §8 — только по явному запуску.
 *
 * Берёт полный черновик доставки (subject + body = greeting/body/signature/legal),
 * не сырой message_body кампании.
 *
 * Usage:
 *   node scripts/backfill-broadcast-chat-mirrors.js --campaign=8
 *   node scripts/backfill-broadcast-chat-mirrors.js --campaign=8 --dry-run
 *   node scripts/backfill-broadcast-chat-mirrors.js --campaign=8 --force
 *     # --force: перезаписать текст уже существующих зеркал
 */

const path = require('path');

async function main() {
  process.chdir(path.join(__dirname, '..'));
  const db = require('../db');
  const broadcastChatRelayService = require('../services/broadcastChatRelayService');
  const { getEncryptionKey } = require('../utils/encryptionUtils');

  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force');
  const campaignArg = args.find((a) => a.startsWith('--campaign='));
  const campaignId = Number(campaignArg?.split('=')[1] || 0);
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    console.error('Нужен --campaign=<id>');
    process.exit(1);
  }

  await broadcastChatRelayService.ensureRelaySchema();
  const key = getEncryptionKey();
  const q = db.getQuery();

  const { rows: camps } = await q(
    'SELECT id, sender_id, message_body, subject FROM broadcast_campaigns WHERE id = $1',
    [campaignId]
  );
  if (!camps.length) {
    console.error(`Кампания ${campaignId} не найдена`);
    process.exit(1);
  }
  const campaign = camps[0];

  const { rows: deliveries } = await q(
    `SELECT recipient_user_id, status, channel_results, sent_at,
            CASE WHEN subject_encrypted IS NULL OR subject_encrypted = '' THEN NULL
                 ELSE decrypt_text(subject_encrypted, $2) END AS subject,
            CASE WHEN body_encrypted IS NULL OR body_encrypted = '' THEN NULL
                 ELSE decrypt_text(body_encrypted, $2) END AS body
       FROM broadcast_deliveries
      WHERE campaign_id = $1
        AND status IN ('sent', 'bounced')
      ORDER BY sent_at ASC`,
    [campaignId, key]
  );

  console.log(
    `campaign=${campaignId} deliveries=${deliveries.length} dryRun=${dryRun} force=${force} fallbackSubject=${JSON.stringify(campaign.subject)}`
  );

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let errors = 0;

  for (const d of deliveries) {
    const recipientUserId = Number(d.recipient_user_id);
    const channels = Array.isArray(d.channel_results) ? d.channel_results : [];
    const emailOk = channels.some((c) => c.channel === 'email' && ['sent', 'bounced'].includes(c.status));
    const tgOk = channels.some((c) => c.channel === 'telegram' && ['sent', 'bounced'].includes(c.status));
    const webOk = channels.some((c) => c.channel === 'web' && c.status === 'sent');
    const channel = webOk ? 'web' : emailOk ? 'email' : tgOk ? 'telegram' : 'email';

    const subject = String(d.subject || campaign.subject || '').trim();
    const body = String(d.body || campaign.message_body || '').trim();
    const content = broadcastChatRelayService.formatChatMirrorContent({ subject, body });
    if (!content) {
      skipped += 1;
      console.warn(`SKIP empty user=${recipientUserId}`);
      continue;
    }

    try {
      const existing = await broadcastChatRelayService.findExistingMirror({
        senderId: campaign.sender_id,
        recipientUserId,
        campaignId
      });

      if (existing) {
        if (!force) {
          skipped += 1;
          continue;
        }
        if (dryRun) {
          console.log(`DRY would update user=${recipientUserId} len=${content.length}`);
          updated += 1;
          continue;
        }
        const res = await broadcastChatRelayService.updateMirrorContent({
          messageId: existing.id,
          content,
          encryptionKey: key,
          sentAt: d.sent_at || null
        });
        if (res.updated) {
          updated += 1;
          console.log(`UPD user=${recipientUserId} message=${existing.id} len=${content.length}`);
        } else {
          skipped += 1;
        }
        continue;
      }

      if (dryRun) {
        console.log(`DRY would mirror user=${recipientUserId} channel=${channel} len=${content.length}`);
        created += 1;
        continue;
      }
      const mirror = await broadcastChatRelayService.mirrorOutbound({
        senderId: campaign.sender_id,
        recipientUserId,
        content,
        channel,
        campaignId,
        encryptionKey: key
      });
      if (mirror.created) {
        created += 1;
        if (d.sent_at && mirror.messageId) {
          await broadcastChatRelayService.updateMirrorContent({
            messageId: mirror.messageId,
            content,
            encryptionKey: key,
            sentAt: d.sent_at
          });
        }
        console.log(`OK user=${recipientUserId} conversation=${mirror.conversationId} channel=${channel}`);
      } else {
        skipped += 1;
      }
    } catch (e) {
      errors += 1;
      console.error(`ERR user=${recipientUserId}: ${e.message}`);
    }
  }

  console.log(JSON.stringify({ campaignId, created, updated, skipped, errors, dryRun, force }, null, 2));
  process.exit(errors ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
