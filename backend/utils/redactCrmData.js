/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Маскирование CRM-данных перед отдачей в LLM.
 * keepChannels: true — оставить email/телефон/telegram (редактор с edit_contacts).
 * ИНН 10/12 с контрольной суммой не маскируется как телефон.
 */

const SENSITIVE_CHANNEL_KEYS = /^(email|phone|telephone|telegram)$/i;
const WALLET_KEYS = /^(wallet|wallet_address)$/i;
const WALLET_RE = /\b0x[a-fA-F0-9]{40}\b/g;

function shortWallet(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

/** Контрольные суммы ИНН 10 / 12 (РФ) — не путать с телефоном. */
function isValidInn(inn) {
  const d = onlyDigits(inn);
  if (d.length === 10) {
    const n = d.split('').map(Number);
    const w = [2, 4, 10, 3, 5, 9, 4, 6, 8];
    const sum = w.reduce((acc, wi, i) => acc + wi * n[i], 0);
    return (sum % 11) % 10 === n[9];
  }
  if (d.length === 12) {
    const n = d.split('').map(Number);
    const w1 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
    const w2 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
    const s1 = w1.reduce((acc, wi, i) => acc + wi * n[i], 0);
    const s2 = w2.reduce((acc, wi, i) => acc + wi * n[i], 0);
    return (s1 % 11) % 10 === n[10] && (s2 % 11) % 10 === n[11];
  }
  return false;
}

function redactText(value, { keepChannels = false } = {}) {
  let out = String(value).replace(WALLET_RE, shortWallet);
  if (keepChannels) return out;
  return out
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email скрыт]')
    .replace(/(?:https?:\/\/)?t\.me\/[A-Za-z0-9_]{3,32}\b/gi, '[telegram скрыт]')
    .replace(/(^|[\s(])@[A-Za-z0-9_]{3,32}\b/g, '$1[telegram скрыт]')
    .replace(/(?:\+?\d[\s().-]*){7,15}\d/g, (match) => {
      const digits = onlyDigits(match);
      if (isValidInn(digits)) return match;
      return '[телефон скрыт]';
    });
}

function redactField(key, value) {
  const text = String(value).trim();
  if (WALLET_KEYS.test(key) && /^0x[a-fA-F0-9]{40}$/.test(text)) return shortWallet(text);
  return `[${key.toLowerCase()} скрыт]`;
}

/**
 * @param {*} value
 * @param {WeakSet|object} [optsOrSeen] WeakSet (старый вызов) или { keepChannels?, seen? }
 */
function redactCrmData(value, optsOrSeen) {
  const opts = optsOrSeen instanceof WeakSet
    ? { seen: optsOrSeen, keepChannels: false }
    : (optsOrSeen && typeof optsOrSeen === 'object' ? optsOrSeen : {});
  const keepChannels = Boolean(opts.keepChannels);
  const seen = opts.seen instanceof WeakSet ? opts.seen : new WeakSet();
  const nextOpts = { keepChannels, seen };

  if (typeof value === 'string') return redactText(value, nextOpts);
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (seen.has(value)) return '[повторная ссылка]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactCrmData(item, nextOpts));
  }

  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (WALLET_KEYS.test(key) && item != null && item !== '') {
      clean[key] = redactField(key, item);
      continue;
    }
    if (!keepChannels && SENSITIVE_CHANNEL_KEYS.test(key) && item != null && item !== '') {
      clean[key] = redactField(key, item);
      continue;
    }
    clean[key] = redactCrmData(item, nextOpts);
  }
  return clean;
}

module.exports = {
  redactText,
  redactCrmData,
  shortWallet,
  isValidInn,
};
