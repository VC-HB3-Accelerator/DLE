/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * fetch_url: GET публичной страницы → текст для модели. Содержимое недоверенное.
 */

const {
  safeFetchText,
  assertSafeUrl,
  isPrivateOrLocalIp,
} = require('../utils/safeHttpFetch');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 20000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10000;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function isBlockedAddress(address) {
  return isPrivateOrLocalIp(address);
}

function isBlockedError(error) {
  return /private|local|port|credentials/i.test(String(error?.message || ''));
}

function blocked() {
  return fail('URL_BLOCKED', 'Адрес во внутренней сети — не загружаю', 403);
}

function parseTarget(raw) {
  try {
    return assertSafeUrl(raw);
  } catch (error) {
    if (isBlockedError(error)) throw blocked();
    throw fail('URL_INVALID', 'Нужна ссылка вида https://…');
  }
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function htmlToText(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const text = html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return {
    title: decodeEntities(title).replace(/\s+/g, ' ').trim(),
    text: decodeEntities(text).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim(),
  };
}

async function fetchUrl({ url } = {}, hooks = {}) {
  parseTarget(url);
  const fetchText = hooks.fetchText || safeFetchText;
  let fetched;
  try {
    fetched = await fetchText(url, {
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      maxRedirects: MAX_REDIRECTS,
      allowedContentTypes: ['text/', 'application/json', 'application/xml', 'application/xhtml+xml'],
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
      validateStatus: (status) => status >= 200 && status < 500,
    });
  } catch (error) {
    if (/timeout/i.test(String(error.message || ''))) {
      throw fail('URL_TIMEOUT', 'Сайт не ответил за 10 секунд', 504);
    }
    if (isBlockedError(error)) throw blocked();
    throw error;
  }

  const mime = String(fetched.contentType || '').split(';')[0].trim().toLowerCase();
  let title = '';
  let text = '';
  if (/html|xml/.test(mime)) {
    ({ title, text } = htmlToText(fetched.body));
  } else if (/^text\/|json/.test(mime)) {
    text = fetched.body;
  }
  return {
    url: String(url),
    final_url: fetched.url,
    status: fetched.status,
    mime: mime || null,
    title,
    text: text.slice(0, MAX_TEXT),
    truncated: fetched.truncated || text.length > MAX_TEXT,
    trusted: false,
  };
}

module.exports = {
  fetchUrl,
  isBlockedAddress,
  parseTarget,
  htmlToText,
};
