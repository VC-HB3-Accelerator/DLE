/**
 * Ключ публикации новостей: выпуск, отзыв, проверка.
 * В базе только SHA-256. Открытый ключ показывается один раз при выпуске.
 */

const crypto = require('crypto');
const db = require('../db');
const accessResolver = require('./accessResolverService');

function loadPermissions() {
  try {
    return require('/app/shared/permissions');
  } catch (_) {
    return require('../../shared/permissions');
  }
}
const { ROLES } = loadPermissions();

const TOKEN_PREFIX = 'dle_pub_';

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

function maskToken(raw) {
  const s = String(raw || '');
  return s.length > 10 ? `${TOKEN_PREFIX}••••${s.slice(-4)}` : `${TOKEN_PREFIX}••••`;
}

function extractRawToken(req) {
  const header = String(req.headers?.authorization || '');
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const alt = String(req.headers?.['x-site-publish-token'] || '').trim();
  return alt;
}

async function userIsEditor(userId) {
  const access = await accessResolver.resolveAccess(userId, { fresh: true });
  return access?.tokenRole === ROLES.EDITOR;
}

async function getActiveForUser(userId) {
  const { rows } = await db.getQuery()(
    `SELECT id, user_id, token_mask, created_at, last_used_at
     FROM site_publish_tokens
     WHERE user_id = $1 AND revoked_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function issue(userId) {
  if (!(await userIsEditor(userId))) {
    const err = new Error('Ключ публикации может выпустить только редактор');
    err.status = 403;
    err.expose = true;
    throw err;
  }
  const raw = `${TOKEN_PREFIX}${crypto.randomBytes(24).toString('hex')}`;
  const q = db.getQuery();
  await q(
    `UPDATE site_publish_tokens SET revoked_at = NOW()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  const { rows } = await q(
    `INSERT INTO site_publish_tokens (user_id, token_hash, token_mask)
     VALUES ($1, $2, $3)
     RETURNING id, user_id, token_mask, created_at`,
    [userId, hashToken(raw), maskToken(raw)]
  );
  return { token: raw, record: rows[0] };
}

async function revoke(userId) {
  const { rowCount } = await db.getQuery()(
    `UPDATE site_publish_tokens SET revoked_at = NOW()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  return { revoked: rowCount > 0 };
}

async function verify(raw) {
  const token = String(raw || '').trim();
  if (!token.startsWith(TOKEN_PREFIX) || token.length < 20) return null;
  const { rows } = await db.getQuery()(
    `SELECT id, user_id FROM site_publish_tokens
     WHERE token_hash = $1 AND revoked_at IS NULL
     LIMIT 1`,
    [hashToken(token)]
  );
  const row = rows[0];
  if (!row) return null;
  if (!(await userIsEditor(row.user_id))) return null;
  db.getQuery()(
    `UPDATE site_publish_tokens SET last_used_at = NOW() WHERE id = $1`,
    [row.id]
  ).catch(() => {});
  return { id: row.id, userId: row.user_id };
}

module.exports = {
  TOKEN_PREFIX,
  extractRawToken,
  getActiveForUser,
  issue,
  revoke,
  verify,
};
