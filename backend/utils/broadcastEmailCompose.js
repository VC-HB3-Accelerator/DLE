/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Сборка письма рассылки из независимых блоков.
 * AI меняет только subject + greeting; body / signature / legal_footer / fingerprint — нет.
 */

const crypto = require('crypto');

const DEFAULT_GREETING = 'Здравствуйте!';
const FINGERPRINT_LENGTH = 20;
/** Без символов, ломающих HTML/MIME: < > & " ' \ */
const FINGERPRINT_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%*_+-=';

const LINK_STYLE = 'color:#0563C1;text-decoration:underline;';
const MAIN_STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#333333;';
const MUTED_STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.4;color:#999999;margin-top:16px;';

/** Абсолютный URL логотипа для HTML-писем (клиенты не резолвят относительные пути). */
const BRAND_LOGO_URL = process.env.BROADCAST_BRAND_LOGO_URL
  || 'https://b2-b4.com/uploads/logos/logo_1793099410576_tec8nn.png';
const BRAND_SITE_URL = process.env.BROADCAST_BRAND_SITE_URL || 'https://b2-b4.com/';
const BRAND_NAME = 'B2-B4.COM';
const BRAND_TAGLINE = process.env.BROADCAST_BRAND_TAGLINE || 'приложение для B2B-сделок с объектами';

/** Плейсхолдер fingerprint только для превью в редакторе. */
const PREVIEW_FINGERPRINT_PLACEHOLDER = '••••••••••••••••••••';

let schemaReady = false;

function normalizePart(value) {
  const text = String(value || '').trim();
  return text || '';
}

/** Уникальный хвост письма (анти-шаблон спама), не через LLM. */
function generateUniqueToken(length = FINGERPRINT_LENGTH) {
  const size = Math.min(Math.max(Number(length) || FINGERPRINT_LENGTH, 12), 32);
  const bytes = crypto.randomBytes(size);
  let out = '';
  for (let i = 0; i < size; i += 1) {
    out += FINGERPRINT_ALPHABET[bytes[i] % FINGERPRINT_ALPHABET.length];
  }
  return out;
}

function isFingerprintLine(line) {
  const s = String(line || '').trim();
  return /^[A-Za-z0-9!@#$%*_\+\-=]{12,32}$/.test(s);
}

/**
 * Склеивает финальное тело письма (plain text, без subject).
 * Порядок: greeting → body → signature → legal → fingerprint.
 */
function composeEmailBody({
  greeting = '',
  body = '',
  signature = '',
  legalFooter = '',
  fingerprint = ''
} = {}) {
  const parts = [
    normalizePart(greeting),
    normalizePart(body),
    normalizePart(signature),
    normalizePart(legalFooter),
    normalizePart(fingerprint)
  ].filter(Boolean);

  return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function resolveGreeting(greeting) {
  const g = normalizePart(greeting);
  return g || DEFAULT_GREETING;
}

/**
 * Разбор склеенного plain-текста письма обратно на блоки.
 * Якоря: fingerprint (хвост), legalFooter / signature из кампании, offerBody (message_body).
 * Greeting персонализирован — берём всё до offerBody.
 */
function normalizeNewlines(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function decomposeEmailBody(plain, {
  offerBody = '',
  signature = '',
  legalFooter = ''
} = {}) {
  let text = normalizeNewlines(plain).trim();
  let fingerprint = '';
  let legal = '';
  let sig = '';
  let greeting = '';
  let body = '';

  if (!text) {
    return {
      greeting: DEFAULT_GREETING,
      body: '',
      signature: '',
      legal_footer: '',
      fingerprint: ''
    };
  }

  const lines = text.split('\n');
  const last = (lines[lines.length - 1] || '').trim();
  if (isFingerprintLine(last)) {
    fingerprint = last;
    text = lines.slice(0, -1).join('\n').trim();
  }

  const legalRef = normalizePart(normalizeNewlines(legalFooter));
  if (legalRef) {
    const idx = text.lastIndexOf(legalRef);
    if (idx >= 0) {
      legal = text.slice(idx).trim();
      text = text.slice(0, idx).trim();
    }
  }

  const sigRef = normalizePart(normalizeNewlines(signature));
  if (sigRef) {
    const idx = text.lastIndexOf(sigRef);
    if (idx >= 0) {
      sig = text.slice(idx).trim();
      text = text.slice(0, idx).trim();
    }
  }

  const offerRef = normalizePart(normalizeNewlines(offerBody));
  if (offerRef) {
    const idx = text.indexOf(offerRef);
    if (idx >= 0) {
      greeting = text.slice(0, idx).trim();
      body = text.slice(idx, idx + offerRef.length).trim();
      const after = text.slice(idx + offerRef.length).trim();
      // если подпись/legal не совпали с якорями кампании — хвост в signature
      if (after && !sig) {
        sig = after;
      }
      return {
        greeting: resolveGreeting(greeting),
        body,
        signature: sig,
        legal_footer: legal,
        fingerprint
      };
    }
  }

  // Fallback: первый блок — greeting, остальное — body
  const blocks = text.split(/\n\n+/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length >= 2) {
    greeting = blocks[0];
    body = blocks.slice(1).join('\n\n');
  } else {
    greeting = DEFAULT_GREETING;
    body = text;
  }

  return {
    greeting: resolveGreeting(greeting),
    body,
    signature: sig,
    legal_footer: legal,
    fingerprint
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Безопасный http(s) URL для редиректа клика.
 * @returns {string|null}
 */
function sanitizeHttpUrl(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw.length > 2048) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.toString();
}

/**
 * Оборачивает целевой URL в click-tracking редирект (если задан wrapHref).
 * Уже tracked / небезопасные URL не трогаем.
 */
function resolveHref(url, wrapHref) {
  const safe = sanitizeHttpUrl(url);
  if (!safe) return null;
  if (/\/api\/email\/track\//i.test(safe)) return safe;
  if (typeof wrapHref === 'function') {
    try {
      const wrapped = wrapHref(safe);
      if (wrapped) return String(wrapped);
    } catch (_) {
      // fallback to direct url
    }
  }
  return safe;
}

// Название бренда в тексте — ссылка на сайт; не часть почты или адреса
const BRAND_MENTION_RE = /(?<![\w@./-])B2-B4\.COM(?![\w/-])/gi;

function escapeWithBrandLinks(text, wrapHref) {
  const raw = String(text || '');
  const href = escapeHtml(resolveHref(BRAND_SITE_URL, wrapHref) || BRAND_SITE_URL);
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(BRAND_MENTION_RE)) {
    out += escapeHtml(raw.slice(last, m.index));
    out += `<a href="${href}" style="${LINK_STYLE}" target="_blank" rel="noopener noreferrer">${escapeHtml(m[0])}</a>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(raw.slice(last));
}

/** Экранирование + синие ссылки + <br>. options.wrapHref(url) → tracked href. */
function linkifyAndEscape(text, options = {}) {
  const wrapHref = options.wrapHref;
  const raw = String(text || '');
  const urlRe = /(https?:\/\/[^\s]+)/g;
  let last = 0;
  let out = '';
  let match = urlRe.exec(raw);
  while (match) {
    out += escapeWithBrandLinks(raw.slice(last, match.index), wrapHref);
    let url = match[1];
    let trailing = '';
    const trimMatch = url.match(/^(.*?)([),.;:!?]+)$/);
    if (trimMatch && !/[/?#]$/.test(trimMatch[1])) {
      url = trimMatch[1];
      trailing = trimMatch[2];
    }
    const href = resolveHref(url, wrapHref) || url;
    out += `<a href="${escapeHtml(href)}" style="${LINK_STYLE}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`;
    out += escapeHtml(trailing);
    last = match.index + match[0].length;
    match = urlRe.exec(raw);
  }
  out += escapeWithBrandLinks(raw.slice(last), wrapHref);
  return out.replace(/\r?\n/g, '<br>');
}

function escapeWithBreaks(text) {
  return escapeHtml(text).replace(/\r?\n/g, '<br>');
}

/**
 * Отделяет основной текст от legal+fingerprint (для HTML-стилей).
 */
function splitMainAndMuted(text, legalFooter = '') {
  const full = String(text || '').trim();
  if (!full) {
    return { main: '', muted: '' };
  }

  const legal = normalizePart(legalFooter);
  if (legal) {
    const idx = full.lastIndexOf(legal);
    if (idx >= 0) {
      return {
        main: full.slice(0, idx).trim(),
        muted: full.slice(idx).trim()
      };
    }
  }

  const lines = full.split(/\n/);
  const last = (lines[lines.length - 1] || '').trim();
  if (isFingerprintLine(last)) {
    return {
      main: lines.slice(0, -1).join('\n').trim(),
      muted: last
    };
  }

  return { main: full, muted: '' };
}

function buildBrandHeaderHtml(options = {}) {
  const logo = escapeHtml(BRAND_LOGO_URL);
  const siteHref = escapeHtml(resolveHref(BRAND_SITE_URL, options.wrapHref) || BRAND_SITE_URL);
  const name = escapeHtml(BRAND_NAME);
  const tagline = escapeHtml(BRAND_TAGLINE);
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;margin:0 0 16px 0;">',
    '<tr>',
    '<td style="padding:0 0 12px 0;border-bottom:1px solid #e5e7eb;">',
    `<a href="${siteHref}" style="text-decoration:none;color:#111827;" target="_blank" rel="noopener noreferrer">`,
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">',
    '<tr>',
    `<td style="vertical-align:middle;padding:0;">`,
    `<img src="${logo}" alt="${name}" width="28" height="28" style="display:block;border:0;width:28px;height:28px;" />`,
    '</td>',
    '<td style="vertical-align:middle;padding:0 0 0 8px;">',
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:#111827;line-height:1.2;">${name}</div>`,
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:400;color:#6b7280;line-height:1.3;margin-top:2px;">${tagline}</div>`,
    '</td>',
    '</tr>',
    '</table>',
    '</a>',
    '</td>',
    '</tr>',
    '</table>'
  ].join('');
}

/**
 * HTML письма: лёгкая шапка бренда, основной текст, ссылки синие,
 * legal + fingerprint — мелкий светло-серый.
 */
function composeEmailHtml({
  greeting = '',
  body = '',
  signature = '',
  legalFooter = '',
  fingerprint = '',
  plainText = null,
  trackingPixelUrl = null,
  wrapHref = null,
  includeBrandHeader = true
} = {}) {
  let mainHtml = '';
  let mutedHtml = '';
  const linkOpts = typeof wrapHref === 'function' ? { wrapHref } : {};

  if (plainText != null) {
    const { main, muted } = splitMainAndMuted(plainText, legalFooter);
    if (main) {
      mainHtml = `<div style="${MAIN_STYLE}">${linkifyAndEscape(main, linkOpts)}</div>`;
    }
    if (muted) {
      mutedHtml = `<div style="${MUTED_STYLE}">${escapeWithBreaks(muted)}</div>`;
    }
  } else {
    const mainParts = [
      normalizePart(greeting),
      normalizePart(body),
      normalizePart(signature)
    ].filter(Boolean);
    const mutedParts = [
      normalizePart(legalFooter),
      normalizePart(fingerprint)
    ].filter(Boolean);

    if (mainParts.length) {
      mainHtml = `<div style="${MAIN_STYLE}">${linkifyAndEscape(mainParts.join('\n\n'), linkOpts)}</div>`;
    }
    if (mutedParts.length) {
      mutedHtml = `<div style="${MUTED_STYLE}">${escapeWithBreaks(mutedParts.join('\n\n'))}</div>`;
    }
  }

  const pixel = trackingPixelUrl
    ? `<img src="${escapeHtml(trackingPixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;" />`
    : '';

  const header = includeBrandHeader ? buildBrandHeaderHtml(linkOpts) : '';

  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>',
    '<body style="margin:0;padding:0;background:#f3f4f6;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;background:#f3f4f6;">',
    '<tr><td align="center" style="padding:16px 8px;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;max-width:600px;background:#ffffff;">',
    '<tr><td style="padding:20px 20px 24px 20px;">',
    header,
    mainHtml,
    mutedHtml,
    pixel,
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '</table>',
    '</body></html>'
  ].join('');
}

/**
 * Превью для редактора: тот же HTML, fingerprint — плейсхолдер.
 */
function composeEmailPreview({
  subject = '',
  greeting = '',
  body = '',
  signature = '',
  legalFooter = '',
  fingerprint = PREVIEW_FINGERPRINT_PLACEHOLDER
} = {}) {
  const plain = composeEmailBody({
    greeting,
    body,
    signature,
    legalFooter,
    fingerprint
  });
  const html = composeEmailHtml({
    greeting,
    body,
    signature,
    legalFooter,
    fingerprint,
    includeBrandHeader: true
  });
  return {
    subject: String(subject || '').trim(),
    plain,
    html
  };
}

/**
 * @param {Function} queryFn — db.getQuery()
 */
async function ensureBroadcastComposeSchema(queryFn) {
  if (schemaReady) return;
  const q = typeof queryFn === 'function' ? queryFn : queryFn;
  await q(`ALTER TABLE broadcast_campaigns ADD COLUMN IF NOT EXISTS greeting TEXT`);
  await q(`ALTER TABLE broadcast_campaigns ADD COLUMN IF NOT EXISTS signature TEXT`);
  await q(`ALTER TABLE broadcast_campaigns ADD COLUMN IF NOT EXISTS legal_footer TEXT`);
  await q(`ALTER TABLE broadcast_campaigns ADD COLUMN IF NOT EXISTS channels JSONB`);
  await q(`ALTER TABLE broadcast_templates ADD COLUMN IF NOT EXISTS greeting TEXT`);
  await q(`ALTER TABLE broadcast_templates ADD COLUMN IF NOT EXISTS signature TEXT`);
  await q(`ALTER TABLE broadcast_templates ADD COLUMN IF NOT EXISTS legal_footer TEXT`);
  schemaReady = true;
}

module.exports = {
  DEFAULT_GREETING,
  FINGERPRINT_LENGTH,
  PREVIEW_FINGERPRINT_PLACEHOLDER,
  BRAND_LOGO_URL,
  BRAND_SITE_URL,
  BRAND_NAME,
  BRAND_TAGLINE,
  normalizePart,
  generateUniqueToken,
  isFingerprintLine,
  composeEmailBody,
  decomposeEmailBody,
  composeEmailHtml,
  composeEmailPreview,
  splitMainAndMuted,
  linkifyAndEscape,
  sanitizeHttpUrl,
  resolveHref,
  resolveGreeting,
  ensureBroadcastComposeSchema
};
