/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Стоп-лист email: адреса, вернувшие отказ «ящика нет» или «спам».
 * Такой адрес снимается с основного, не может стать основным,
 * не получает рассылок и тег «Почта принимает».
 */

'use strict';

const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');

const REASONS = ['hard_bounce', 'spam_bounce', 'manual'];
const STOP_LIST_ERROR = 'Адрес в стоп-листе: на него уже был отказ доставки';

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email && email.includes('@') ? email : null;
}

/** Таблица появляется миграцией 268; до неё стоп-лист считается пустым. */
function isMissingTable(error) {
  return error && error.code === '42P01';
}

/** Отказ из-за нашего сервера-отправителя (IP в чёрном списке, старый Exchange) — адрес получателя ни при чём. */
const SENDER_SIDE_RE = /dnsbl|spamhaus|your ip|ip listed|blacklist|out-of-date|exchangebuildcompliance/i;
const HARD_RE = /\b5\.1\.\d+|\b5\.4\.(?:4|6|12|14|108)\b|invalid mailbox|not found|unknown user|user unknown|no such user|does not exist|not in use|recipient rejected|recipient address|unrouteable|relay not permitted|no mailbox|user not found|mxloopback|hop count exceeded/i;
const POLICY_RE = /spam|unsolicited|unwanted|phish|blocked|\bban\b|sendernotauthenticated|unauthenticated|relay access denied|restriction/i;
const SOFT_RE = /(?<![\d.])4\.\d+\.\d+|quota|mailbox full|message delayed|message expired|temp|timeout|\b5\.2\.2\b/i;

function classifyBounceMessage(message) {
  const msg = String(message || '');
  if (SENDER_SIDE_RE.test(msg)) return 'soft';
  if (/^\s*4\d\d\b/.test(msg)) return 'soft';
  if (HARD_RE.test(msg)) return 'hard';
  if (POLICY_RE.test(msg)) return 'policy';
  if (SOFT_RE.test(msg)) return 'soft';
  if (/^\s*5|\b5\.\d+\.\d+/.test(msg)) return 'hard';
  return 'unknown';
}

/** Причина для стоп-листа по тексту отказа; временные и нераспознанные — null. */
function stopReasonForBounce(message) {
  const kind = classifyBounceMessage(message);
  if (kind === 'hard') return 'hard_bounce';
  if (kind === 'policy') return 'spam_bounce';
  return null;
}

async function listedSet(emails = []) {
  const list = [...new Set((emails || []).map(normalizeEmail).filter(Boolean))];
  if (!list.length) return new Set();
  try {
    const { rows } = await db.getQuery()(
      `SELECT decrypt_text(email_encrypted, $2) AS email
       FROM email_stop_list
       WHERE email_encrypted = ANY(
         SELECT encrypt_text(e, $2) FROM unnest($1::text[]) AS e
       )`,
      [list, getEncryptionKey()]
    );
    return new Set(rows.map((r) => normalizeEmail(r.email)).filter(Boolean));
  } catch (error) {
    if (isMissingTable(error)) return new Set();
    throw error;
  }
}

async function isListed(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return (await listedSet([normalized])).has(normalized);
}

/**
 * У контакта нет чистого основного email, но есть адрес из стоп-листа —
 * «Почта принимает» ставить нельзя.
 */
async function userEmailBlocked(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return false;
  try {
    const { rows } = await db.getQuery()(
      `SELECT
         COALESCE(bool_or(COALESCE(ui.is_primary, false) AND sl.id IS NULL), false) AS clean_primary,
         COALESCE(bool_or(sl.id IS NOT NULL), false) AS any_listed
       FROM user_identities ui
       LEFT JOIN email_stop_list sl ON sl.email_encrypted = ui.provider_id_encrypted
       WHERE ui.user_id = $1
         AND ui.provider_encrypted = encrypt_text('email', $2)`,
      [uid, getEncryptionKey()]
    );
    return Boolean(rows[0]?.any_listed) && !rows[0]?.clean_primary;
  } catch (error) {
    if (isMissingTable(error)) return false;
    throw error;
  }
}

/**
 * Снять адрес с основного у всех контактов; основным сделать другой адрес
 * контакта не из стоп-листа, иначе — тег «Почта не принимает».
 */
async function demotePrimary(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return { demoted: [] };
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `UPDATE user_identities
     SET is_primary = false
     WHERE provider_encrypted = encrypt_text('email', $2)
       AND provider_id_encrypted = encrypt_text($1, $2)
       AND is_primary = true
     RETURNING user_id`,
    [normalized, encryptionKey]
  );

  const identityService = require('./identity-service');
  const contactSiteParserService = require('./contactSiteParserService');
  const demoted = [];
  for (const row of rows) {
    const userId = Number(row.user_id);
    let promotedTo = null;
    const candidates = (await identityService.listIdentitiesRaw(userId, 'email'))
      .filter((r) => !r.is_primary && normalizeEmail(r.provider_id) !== normalized);
    const listed = await listedSet(candidates.map((r) => r.provider_id));
    for (const candidate of candidates) {
      if (listed.has(normalizeEmail(candidate.provider_id))) continue;
      const result = await identityService.setPrimaryIdentity(userId, candidate.id, { silent: true });
      if (result.success) {
        promotedTo = normalizeEmail(candidate.provider_id);
        break;
      }
    }
    if (!promotedTo) {
      try {
        await contactSiteParserService.applyEmailAvailabilityTag(
          userId,
          contactSiteParserService.EMAIL_AVAILABILITY_TAGS.dead
        );
      } catch (error) {
        logger.warn(`[emailStopList] dead tag user=${userId}: ${error.message}`);
      }
    }
    demoted.push({ userId, promotedTo });
  }
  return { demoted };
}

/**
 * Внести адрес в стоп-лист и снять его с основных.
 * Повторный отказ обновляет причину и текст, ручная запись не перезаписывается.
 */
async function addToStopList({ email, reason, diagnostic = null, campaignId = null }) {
  const normalized = normalizeEmail(email);
  if (!normalized) return { added: false, reason: 'bad_email' };
  if (!REASONS.includes(reason)) return { added: false, reason: 'bad_reason' };

  const { rows } = await db.getQuery()(
    `INSERT INTO email_stop_list (email_encrypted, reason, diagnostic, campaign_id)
     VALUES (encrypt_text($1, $5), $2, $3, $4)
     ON CONFLICT (email_encrypted) DO UPDATE SET
       reason = CASE WHEN email_stop_list.reason = 'manual' THEN email_stop_list.reason ELSE EXCLUDED.reason END,
       diagnostic = COALESCE(EXCLUDED.diagnostic, email_stop_list.diagnostic),
       campaign_id = COALESCE(EXCLUDED.campaign_id, email_stop_list.campaign_id),
       updated_at = NOW()
     RETURNING (xmax = 0) AS inserted`,
    [normalized, reason, diagnostic ? String(diagnostic).slice(0, 2000) : null, campaignId || null, getEncryptionKey()]
  );
  const { demoted } = await demotePrimary(normalized);
  if (rows[0]?.inserted) {
    logger.info(`[emailStopList] +${reason}: ${normalized}, снят с основного у ${demoted.length}`);
  }
  return { added: Boolean(rows[0]?.inserted), email: normalized, reason, demoted };
}

async function removeFromStopList(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return { removed: false };
  const res = await db.getQuery()(
    'DELETE FROM email_stop_list WHERE email_encrypted = encrypt_text($1, $2)',
    [normalized, getEncryptionKey()]
  );
  return { removed: Boolean(res.rowCount) };
}

module.exports = {
  STOP_LIST_ERROR,
  normalizeEmail,
  classifyBounceMessage,
  stopReasonForBounce,
  listedSet,
  isListed,
  userEmailBlocked,
  demotePrimary,
  addToStopList,
  removeFromStopList,
};
