/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Поиск контактов без decrypt-scan:
 * exact (email/phone/ИНН/id) + HMAC-токены по целым словам (имя/комментарий/… ).
 */

const crypto = require('crypto');
const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');

const TOKEN_BYTES = 16;
const MIN_QUERY_LEN = 2;
/** Индекс считаем готовым, когда покрыто ≥98% users (иначе — legacy LIKE). */
const INDEX_READY_RATIO = 0.98;

let searchKeyCache = null;
/** null = неизвестно; true только когда покрытие достаточное */
let indexReadyCache = null;

function searchKey() {
  if (searchKeyCache) return searchKeyCache;
  searchKeyCache = crypto
    .createHmac('sha256', getEncryptionKey())
    .update('contact-search-v2-words')
    .digest();
  return searchKeyCache;
}

async function isIndexPopulated() {
  if (indexReadyCache === true) return true;
  try {
    const { rows } = await db.getQuery()(
      `SELECT
         (SELECT COUNT(*)::float FROM users) AS total,
         (SELECT COUNT(DISTINCT user_id)::float FROM contact_search_tokens) AS indexed`
    );
    const total = Number(rows[0]?.total) || 0;
    const indexed = Number(rows[0]?.indexed) || 0;
    if (total > 0 && indexed / total >= INDEX_READY_RATIO) {
      indexReadyCache = true;
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function markIndexPopulated() {
  /* покрытие проверяем в isIndexPopulated; не форсим true на первой записи */
  indexReadyCache = null;
}

function hmacToken(label, value) {
  return crypto
    .createHmac('sha256', searchKey())
    .update(`${label}:${value}`, 'utf8')
    .digest()
    .subarray(0, TOKEN_BYTES);
}

function normalizeText(raw) {
  return String(raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[«»„“”"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitWords(text) {
  const t = normalizeText(text);
  if (!t) return [];
  return t.split(/[\s.,;:()\/\\_|+\-–—]+/).filter((w) => w.length >= MIN_QUERY_LEN);
}

function digitsOnly(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function uniqBuffers(list) {
  const seen = new Set();
  const out = [];
  for (const buf of list) {
    if (!Buffer.isBuffer(buf) || !buf.length) continue;
    const hex = buf.toString('hex');
    if (seen.has(hex)) continue;
    seen.add(hex);
    out.push(buf);
  }
  return out;
}

/** Индексация текста: полная строка + каждое слово (+ слово без дефисов). */
function tokensForText(text) {
  const t = normalizeText(text);
  if (!t || t.length < MIN_QUERY_LEN) return [];
  const out = [hmacToken('full', t)];
  for (const w of splitWords(t)) {
    out.push(hmacToken('w', w));
    if (w.includes('-')) {
      const compact = w.replace(/-/g, '');
      if (compact.length >= MIN_QUERY_LEN) out.push(hmacToken('w', compact));
    }
  }
  return uniqBuffers(out);
}

/** Индексация телефона: полные и суффиксы (для хранения). */
function tokensForPhone(raw) {
  const d = digitsOnly(raw);
  if (d.length < 4) return [];
  const out = [hmacToken('phone', d)];
  for (const len of [4, 7, 10, 11]) {
    if (d.length >= len) out.push(hmacToken('phone', d.slice(-len)));
  }
  return uniqBuffers(out);
}

/** Запрос по телефону: только длинные/точные токены. */
function tokensForPhoneQuery(raw) {
  const d = digitsOnly(raw);
  if (d.length < 10) {
    if (d.length < 4) return [];
    return [hmacToken('phone', d)];
  }
  const out = [hmacToken('phone', d)];
  if (d.length >= 10) out.push(hmacToken('phone', d.slice(-10)));
  if (d.length >= 11) out.push(hmacToken('phone', d.slice(-11)));
  if (d.length === 11 && (d.startsWith('7') || d.startsWith('8'))) {
    out.push(hmacToken('phone', d.slice(1)));
  }
  return uniqBuffers(out);
}

function tokensForIdentity(provider, value) {
  const p = String(provider || '').toLowerCase();
  const v = String(value || '').trim();
  if (!v) return [];
  if (p === 'phone') return tokensForPhone(v);
  if (p === 'email') {
    const email = normalizeText(v);
    return uniqBuffers([...tokensForText(email), hmacToken('email', email)]);
  }
  return tokensForText(v);
}

/**
 * @returns {{ mode: 'id', userId: number }
 *   | { mode: 'exact_identity', values: string[], emailToken?: Buffer }
 *   | { mode: 'phone', values: string[], tokens: Buffer[] }
 *   | { mode: 'tokens', tokens: Buffer[], need: number }
 *   | { mode: 'empty' }}
 */
function planSearch(rawSearch) {
  const raw = String(rawSearch || '').trim();
  if (!raw) return { mode: 'empty' };

  const idRaw = raw.replace(/^#/, '');
  if (/^\d+$/.test(idRaw) && idRaw.length <= 9) {
    const userId = Number(idRaw);
    if (Number.isInteger(userId) && userId > 0) return { mode: 'id', userId };
  }

  if (raw.includes('@')) {
    const email = normalizeText(raw);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        mode: 'exact_identity',
        values: [email],
        emailToken: hmacToken('email', email),
      };
    }
  }

  const digits = digitsOnly(raw);
  if (digits.length >= 10 && /^\+?[\d\s()\-]+$/.test(raw)) {
    const values = new Set([digits]);
    if (digits.length === 11 && digits.startsWith('8')) values.add(`7${digits.slice(1)}`);
    if (digits.length === 11 && digits.startsWith('7')) values.add(digits);
    if (digits.length === 10) {
      values.add(`7${digits}`);
      values.add(`8${digits}`);
    }
    return {
      mode: 'phone',
      values: [...values],
      tokens: tokensForPhoneQuery(digits),
    };
  }

  const t = normalizeText(raw);
  if (t.length < MIN_QUERY_LEN) return { mode: 'empty' };

  const words = splitWords(t);
  if (!words.length) return { mode: 'empty' };

  const tokens = [];
  for (const w of words) {
    tokens.push(hmacToken('w', w));
    if (w.includes('-')) {
      const compact = w.replace(/-/g, '');
      if (compact.length >= MIN_QUERY_LEN) tokens.push(hmacToken('w', compact));
    }
  }
  // Точное совпадение всей строки (если имя сохранено одной фразой)
  tokens.push(hmacToken('full', t));

  const uniqueWords = [...new Set(words)];
  return {
    mode: 'tokens',
    tokens: uniqBuffers(tokens),
    // Все слова запроса должны совпасть (full — бонус, не обязателен)
    need: Math.max(1, uniqueWords.length),
  };
}

function wrapOwnScope(sql, where, params, idx, { identitySearchOwnOnly, adminId, rawSearch }) {
  if (!identitySearchOwnOnly) {
    where.push(sql);
    return idx;
  }
  where.push(`(
    (${sql} AND (u.id = $${idx} OR EXISTS (
      SELECT 1 FROM contact_provenance cps
      WHERE cps.contact_user_id = u.id AND cps.imported_by = $${idx}
    )))
    OR u.id::text = $${idx + 1}
  )`);
  params.push(adminId, String(rawSearch).replace(/^#/, ''));
  return idx + 2;
}

async function replaceUserTokens(userId, tokenBuffers) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM contact_search_tokens WHERE user_id = $1', [uid]);
    const list = uniqBuffers(tokenBuffers || []);
    if (list.length) {
      const params = [];
      const values = list.map((tok, i) => {
        params.push(uid, tok);
        return `($${i * 2 + 1}, $${i * 2 + 2})`;
      });
      await client.query(
        `INSERT INTO contact_search_tokens (user_id, token) VALUES ${values.join(', ')}
         ON CONFLICT DO NOTHING`,
        params
      );
    }
    await client.query('COMMIT');
    markIndexPopulated();
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function rebuildUser(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;
  const key = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
            ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
            ELSE decrypt_text(last_name_encrypted, $2) END AS last_name,
       CASE WHEN comment_encrypted IS NULL OR comment_encrypted = '' THEN NULL
            ELSE decrypt_text(comment_encrypted, $2) END AS comment,
       CASE WHEN link_encrypted IS NULL OR link_encrypted = '' THEN NULL
            ELSE decrypt_text(link_encrypted, $2) END AS link
     FROM users WHERE id = $1`,
    [uid, key]
  );
  const user = rows[0];
  if (!user) {
    await db.getQuery()('DELETE FROM contact_search_tokens WHERE user_id = $1', [uid]);
    return;
  }
  const { rows: idRows } = await db.getQuery()(
    `SELECT decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS provider_id
       FROM user_identities WHERE user_id = $1`,
    [uid, key]
  );
  const tokens = [];
  for (const field of [user.first_name, user.last_name, user.comment, user.link]) {
    tokens.push(...tokensForText(field));
  }
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ');
  if (fullName) tokens.push(...tokensForText(fullName));
  for (const row of idRows) {
    tokens.push(...tokensForIdentity(row.provider, row.provider_id));
  }
  await replaceUserTokens(uid, tokens);
}

function rebuildUserSafe(userId) {
  rebuildUser(userId).catch((err) => {
    logger.warn(`[contactSearchIndex] rebuild user ${userId}: ${err.message}`);
  });
}

/** Старый decrypt LIKE — пока индекс не готов (≥98% покрытия). */
function appendLegacyDecryptSearch(rawSearch, where, params, idx, {
  encryptionKey,
  identitySearchOwnOnly = false,
  adminId = null,
} = {}) {
  const raw = String(rawSearch || '').trim();
  const searchLike = `%${raw.toLowerCase()}%`;
  const searchDigits = raw.replace(/\D/g, '');
  const searchParts = [
    `LOWER(COALESCE(decrypt_text(u.first_name_encrypted, $${idx++}), '')) LIKE $${idx++}`,
    `LOWER(COALESCE(decrypt_text(u.last_name_encrypted, $${idx++}), '')) LIKE $${idx++}`,
    `LOWER(COALESCE(decrypt_text(u.comment_encrypted, $${idx++}), '')) LIKE $${idx++}`,
    `LOWER(COALESCE(decrypt_text(u.link_encrypted, $${idx++}), '')) LIKE $${idx++}`,
    `EXISTS (
      SELECT 1 FROM user_identities ui
      WHERE ui.user_id = u.id
        AND LOWER(decrypt_text(ui.provider_id_encrypted, $${idx++})) LIKE $${idx++}
    )`,
  ];
  params.push(encryptionKey, searchLike);
  params.push(encryptionKey, searchLike);
  params.push(encryptionKey, searchLike);
  params.push(encryptionKey, searchLike);
  params.push(encryptionKey, searchLike);
  if (searchDigits.length >= 4) {
    searchParts.push(`EXISTS (
      SELECT 1 FROM user_identities ui_phone
      WHERE ui_phone.user_id = u.id
        AND decrypt_text(ui_phone.provider_encrypted, $${idx++}) = 'phone'
        AND regexp_replace(decrypt_text(ui_phone.provider_id_encrypted, $${idx++}), '\\D', '', 'g') LIKE $${idx++}
    )`);
    params.push(encryptionKey, encryptionKey, `%${searchDigits}%`);
  }
  const searchSql = `(${searchParts.join(' OR ')})`;
  return wrapOwnScope(searchSql, where, params, idx, {
    identitySearchOwnOnly,
    adminId,
    rawSearch: raw,
  });
}

/**
 * Добавляет условие поиска. Возвращает следующий idx (Promise).
 */
async function appendSearchWhere(rawSearch, where, params, idx, {
  encryptionKey,
  identitySearchOwnOnly = false,
  adminId = null,
} = {}) {
  const plan = planSearch(rawSearch);
  const scope = { identitySearchOwnOnly, adminId, rawSearch };
  if (plan.mode === 'empty') return idx;

  if (plan.mode === 'id') {
    where.push(`u.id = $${idx++}`);
    params.push(plan.userId);
    return idx;
  }

  if (plan.mode === 'exact_identity') {
    const parts = plan.values.map((val) => {
      const p = `EXISTS (
        SELECT 1 FROM user_identities ui
        WHERE ui.user_id = u.id
          AND ui.provider_id_encrypted = encrypt_text($${idx}, $${idx + 1})
      )`;
      params.push(val, encryptionKey);
      idx += 2;
      return p;
    });
    if (plan.emailToken && (await isIndexPopulated())) {
      parts.push(`u.id IN (
        SELECT user_id FROM contact_search_tokens WHERE token = $${idx}
      )`);
      params.push(plan.emailToken);
      idx += 1;
    }
    return wrapOwnScope(`(${parts.join(' OR ')})`, where, params, idx, scope);
  }

  const useTokens = await isIndexPopulated();

  if (plan.mode === 'phone') {
    const parts = plan.values.map((val) => {
      const p = `EXISTS (
        SELECT 1 FROM user_identities ui
        WHERE ui.user_id = u.id
          AND ui.provider_id_encrypted = encrypt_text($${idx}, $${idx + 1})
      )`;
      params.push(val, encryptionKey);
      idx += 2;
      return p;
    });
    if (useTokens && plan.tokens?.length) {
      parts.push(`u.id IN (
        SELECT user_id FROM contact_search_tokens
        WHERE token = ANY($${idx}::bytea[])
        GROUP BY user_id
        HAVING COUNT(DISTINCT token) >= 1
      )`);
      params.push(plan.tokens);
      idx += 1;
    } else if (!useTokens) {
      return appendLegacyDecryptSearch(rawSearch, where, params, idx, {
        encryptionKey,
        identitySearchOwnOnly,
        adminId,
      });
    }
    return wrapOwnScope(`(${parts.join(' OR ')})`, where, params, idx, scope);
  }

  if (plan.mode === 'tokens') {
    if (!useTokens) {
      return appendLegacyDecryptSearch(rawSearch, where, params, idx, {
        encryptionKey,
        identitySearchOwnOnly,
        adminId,
      });
    }
    const sql = `u.id IN (
      SELECT user_id FROM contact_search_tokens
      WHERE token = ANY($${idx}::bytea[])
      GROUP BY user_id
      HAVING COUNT(DISTINCT token) >= $${idx + 1}
    )`;
    params.push(plan.tokens, plan.need);
    idx += 2;
    return wrapOwnScope(sql, where, params, idx, scope);
  }

  return idx;
}

module.exports = {
  planSearch,
  rebuildUser,
  rebuildUserSafe,
  replaceUserTokens,
  appendSearchWhere,
  tokensForText,
  tokensForIdentity,
  isIndexPopulated,
  MIN_QUERY_LEN,
};
