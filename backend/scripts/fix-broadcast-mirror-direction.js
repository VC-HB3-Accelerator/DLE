/**
 * Исходящие зеркала рассылки: direction incoming → outgoing.
 * Ответы контакта (metadata.broadcast_reply) не трогает.
 *
 * Usage: node scripts/fix-broadcast-mirror-direction.js [--dry-run]
 */
const db = require('../db');
const { getEncryptionKey } = require('../utils/encryptionUtils');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const key = getEncryptionKey();
  const q = db.getQuery();

  const before = await q(
    `SELECT direction, count(*)::int AS c
     FROM messages
     WHERE metadata ? 'broadcast_campaign_id'
     GROUP BY direction
     ORDER BY direction`
  );
  console.log('before', before.rows);

  if (dryRun) {
    const would = await q(
      `SELECT count(*)::int AS c
       FROM messages
       WHERE metadata ? 'broadcast_campaign_id'
         AND COALESCE(metadata->>'broadcast_reply', 'false') NOT IN ('true', '1')
         AND direction = 'incoming'`
    );
    console.log('dryRun wouldUpdate', would.rows[0].c);
    process.exit(0);
  }

  const upd = await q(
    `UPDATE messages
     SET direction = 'outgoing',
         direction_encrypted = encrypt_text('outgoing', $1)
     WHERE metadata ? 'broadcast_campaign_id'
       AND COALESCE(metadata->>'broadcast_reply', 'false') NOT IN ('true', '1')
       AND direction = 'incoming'
     RETURNING id`,
    [key]
  );
  console.log('updated', upd.rowCount);

  const after = await q(
    `SELECT direction, count(*)::int AS c
     FROM messages
     WHERE metadata ? 'broadcast_campaign_id'
     GROUP BY direction
     ORDER BY direction`
  );
  console.log('after', after.rows);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
