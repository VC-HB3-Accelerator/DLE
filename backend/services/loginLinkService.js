/**
 * Одноразовая ссылка «Войти и открыть беседу» из письма и Telegram (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 7.1).
 * В БД — только SHA-256 токена; ссылка тратится один раз и живёт TTL_HOURS. Вход — POST со страницы /login-link,
 * поэтому почтовые сканеры, открывающие ссылку без JavaScript, её не тратят.
 */
const crypto = require('crypto');
const db = require('../db');

const TTL_HOURS = 24;
const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://b2-b4.com').replace(/\/$/, '');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const hashToken = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');

/** Только путь внутри сайта: «/admin-chat/5», не «//host» и не «http://…» */
function safePath(path) {
  const p = String(path || '');
  return /^\/(?!\/)[^\s\\]*$/.test(p) ? p : '/personal-messages';
}

async function create(userId, redirectPath) {
  const raw = crypto.randomBytes(32).toString('hex');
  await db.getQuery()(
    `INSERT INTO login_links (token_hash, user_id, redirect_path, expires_at)
     VALUES ($1, $2, $3, NOW() + make_interval(hours => $4))`,
    [hashToken(raw), Number(userId), safePath(redirectPath), TTL_HOURS]
  );
  return `${FRONTEND_URL}/login-link#token=${raw}`;
}

/** @returns {Promise<{ userId: number, redirectPath: string }>} */
async function consume(rawToken) {
  const token = String(rawToken || '').trim();
  if (!/^[0-9a-f]{64}$/.test(token)) throw httpError(400, 'Ссылка недействительна');
  const q = db.getQuery();
  const used = (await q(
    `UPDATE login_links SET used_at = NOW()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
      RETURNING user_id, redirect_path`,
    [hashToken(token)]
  )).rows[0];
  if (used) return { userId: used.user_id, redirectPath: safePath(used.redirect_path) };
  const row = (await q('SELECT used_at FROM login_links WHERE token_hash = $1', [hashToken(token)])).rows[0];
  if (!row) throw httpError(404, 'Ссылка недействительна');
  throw httpError(410, row.used_at ? 'Ссылка уже использована — войдите по почте' : 'Срок ссылки истёк — войдите по почте');
}

module.exports = { TTL_HOURS, create, consume, safePath };
