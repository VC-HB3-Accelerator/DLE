/**
 * Значения полей письма рассылки для контакта (ТЗ/в-работе/TZ_CONTACT_INN_COLUMN_AND_LETTER_FIELDS.ru.md, п. 4.1–4.2):
 * реквизиты из комментария контакта; приёмная — городской телефон и общий ящик контакта.
 */
const db = require('../db');
const { getEncryptionKey } = require('../utils/encryptionUtils');
const { parseRegistryComment, FIELD_BY_KEY } = require('../utils/contactRegistryComment');

const RECEPTION_EMAIL_RE = /^(info|office|priem|priemnaya|reception|secretary|sekretar|mail|post|general|contact)@/i;
const REGISTRY_VALUE_KEYS = Object.values(FIELD_BY_KEY).filter((field) => field !== 'manager');

/** +7XXXXXXXXXX или null для нероссийского номера */
function russianDigits(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  if (d.length === 10) d = `7${d}`;
  return d.length === 11 && d.startsWith('7') ? d : null;
}

function formatPhone(raw) {
  const d = russianDigits(raw);
  if (!d) return String(raw || '').trim() || null;
  return `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
}

/** Первый городской (не +79…, не 8-800) → первый мобильный */
function pickReceptionPhone(phones) {
  const ru = phones.map((p) => ({ raw: p, d: russianDigits(p) })).filter((p) => p.d);
  const landline = ru.find((p) => !p.d.startsWith('79') && !p.d.startsWith('7800'));
  const mobile = ru.find((p) => p.d.startsWith('79'));
  const pick = landline || mobile;
  return pick ? formatPhone(pick.raw) : null;
}

function pickReceptionEmail(emails, primaryEmail) {
  return emails.find((e) => RECEPTION_EMAIL_RE.test(e)) || primaryEmail || null;
}

function formatRevenue(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return `${n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} руб.`;
}

async function getLetterFields(userId) {
  const uid = Number(userId);
  const key = getEncryptionKey();
  const q = db.getQuery();

  const user = (await q(
    `SELECT CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
            CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
                 ELSE decrypt_text(last_name_encrypted, $2) END AS last_name,
            CASE WHEN comment_encrypted IS NULL OR comment_encrypted = '' THEN NULL
                 ELSE decrypt_text(comment_encrypted, $2) END AS comment,
            CASE WHEN link_encrypted IS NULL OR link_encrypted = '' THEN NULL
                 ELSE decrypt_text(link_encrypted, $2) END AS link
       FROM users WHERE id = $1`,
    [uid, key]
  )).rows[0] || {};

  const { rows: identities } = await q(
    `SELECT decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS value,
            COALESCE(is_primary, false) AS is_primary
       FROM user_identities WHERE user_id = $1
      ORDER BY is_primary DESC, id ASC`,
    [uid, key]
  );
  const byProvider = (provider) => identities.filter((r) => r.provider === provider).map((r) => String(r.value || '').trim()).filter(Boolean);
  const emails = byProvider('email').map((e) => e.toLowerCase());
  const primaryEmail = identities.find((r) => r.provider === 'email' && r.is_primary)?.value || null;

  const fromComment = parseRegistryComment(user.comment) || {};

  const registry = {};
  for (const k of REGISTRY_VALUE_KEYS) {
    const v = fromComment[k];
    registry[k] = v == null || v === '' ? null : v;
  }
  registry.managerName = fromComment.managerName || null;
  registry.managerPost = fromComment.managerPost || null;

  return {
    ...registry,
    revenue: formatRevenue(registry.revenue),
    name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null,
    site: String(user.link || '').trim() || byProvider('website')[0] || null,
    receptionPhone: pickReceptionPhone(byProvider('phone')),
    receptionEmail: pickReceptionEmail(emails, primaryEmail),
  };
}

module.exports = { getLetterFields, pickReceptionPhone, pickReceptionEmail, formatPhone, formatRevenue };
