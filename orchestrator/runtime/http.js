'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { URL } = require('url');
const {
  safeFetchBuffer,
  safeFetchText,
} = require('../../backend/utils/safeHttpFetch');

const UA =
  'Mozilla/5.0 (compatible; B2B4OrchestratorLab/0.1; +https://b2-b4.com)';

async function fetchText(url, { timeoutMs = 25000 } = {}) {
  const res = await safeFetchText(url, {
    timeoutMs,
    maxBytes: 2 * 1024 * 1024,
    maxRedirects: 3,
    allowedContentTypes: [
      'text/',
      'application/xhtml+xml',
      'application/json',
    ],
    validateStatus: (status) => status >= 200 && status < 600,
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*' },
  });
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    url: res.url,
    text: res.body,
  };
}

function absolutize(base, href) {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

function extractImageUrls(html, pageUrl) {
  const out = new Set();
  const reSrc = /(?:src|data-src|data-original)=["']([^"']+)["']/gi;
  let m;
  while ((m = reSrc.exec(html))) {
    const abs = absolutize(pageUrl, m[1]);
    if (!abs) continue;
    if (/\.(svg)(\?|$)/i.test(abs)) continue;
    if (/logo|icon|sprite|favicon|1x1|pixel|tracking/i.test(abs)) continue;
    if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(abs) || /\/image|\/media|\/upload|\/photo/i.test(abs)) {
      out.add(abs.split('#')[0]);
    }
  }
  const reOg = /property=["']og:image["'][^>]*content=["']([^"']+)["']/gi;
  while ((m = reOg.exec(html))) {
    const abs = absolutize(pageUrl, m[1]);
    if (abs) out.add(abs.split('#')[0]);
  }
  const reContentOg = /content=["']([^"']+)["'][^>]*property=["']og:image["']/gi;
  while ((m = reContentOg.exec(html))) {
    const abs = absolutize(pageUrl, m[1]);
    if (abs) out.add(abs.split('#')[0]);
  }
  return [...out].slice(0, 80);
}

function extractLinks(html, pageUrl, hostAllow) {
  const out = [];
  const re = /href=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const abs = absolutize(pageUrl, m[1]);
    if (!abs || !/^https?:/i.test(abs)) continue;
    try {
      const u = new URL(abs);
      if (hostAllow && !hostAllow.some((h) => u.hostname.endsWith(h))) continue;
      if (/\.(pdf|zip|docx?)(\?|$)/i.test(u.pathname)) continue;
      out.push(abs.split('#')[0]);
    } catch {
      /* ignore */
    }
  }
  return [...new Set(out)].slice(0, 40);
}

async function downloadBinary(url, destPath, { timeoutMs = 60000, maxBytes = 12 * 1024 * 1024 } = {}) {
  const res = await safeFetchBuffer(url, {
    timeoutMs,
    maxBytes,
    maxRedirects: 3,
    allowedContentTypes: [
      'image/',
      'video/',
      'application/pdf',
      'application/octet-stream',
    ],
    headers: { 'User-Agent': UA, Accept: 'image/*,video/*,*/*' },
  });
  const buf = res.body;
  if (buf.length < 2000) throw new Error(`too small ${buf.length}`);
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  await fsp.writeFile(destPath, buf);
  const mime = String(res.contentType || '').split(';')[0].trim();
  return { bytes: buf.length, mime, path: destPath };
}

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'e')
    .replace(/[^a-z0-9а-я]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || `item-${crypto.randomUUID().slice(0, 8)}`;
}

function extFromUrlOrMime(url, mime) {
  if (/png/i.test(mime || '')) return '.png';
  if (/webp/i.test(mime || '')) return '.webp';
  if (/gif/i.test(mime || '')) return '.gif';
  if (/mp4/i.test(mime || '')) return '.mp4';
  const m = String(url || '').match(/\.(jpe?g|png|webp|gif|mp4)(\?|$)/i);
  if (m) return `.${m[1].toLowerCase().replace('jpeg', 'jpg')}`;
  return '.jpg';
}

module.exports = {
  fetchText,
  extractImageUrls,
  extractLinks,
  downloadBinary,
  slugify,
  extFromUrlOrMime,
  UA,
};
