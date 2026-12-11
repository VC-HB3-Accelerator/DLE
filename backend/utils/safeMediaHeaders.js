/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Content-Type / Content-Disposition для пользовательских файлов (чат, медиатека).
 * MIME приходит от клиента: показывать в браузере только то, что не исполняет скрипты,
 * иначе загруженный HTML/SVG выполнится на нашем домене с сессией того, кто открыл ссылку.
 */

const INLINE_SAFE_MIME = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|application\/pdf)$/;
/** SVG нужен как image/svg+xml для <img>; при прямом открытии sandbox не даёт выполнить скрипты */
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/**
 * @param {import('http').ServerResponse} res
 * @param {{ mime?: string, filename?: string, disposition?: boolean }} opts
 *   disposition=false — не ставить Content-Disposition (ответ 206 на Range)
 */
function setSafeMediaHeaders(res, { mime, filename, disposition = true } = {}) {
  const baseMime = String(mime || '').split(';')[0].trim().toLowerCase();
  const isSvg = baseMime === 'image/svg+xml';
  const inline = isSvg || INLINE_SAFE_MIME.test(baseMime);
  res.setHeader('Content-Type', inline ? baseMime : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (isSvg) res.setHeader('Content-Security-Policy', SVG_CSP);
  if (disposition) {
    const name = String(filename || 'file').replace(/[\r\n]/g, '');
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`
    );
  }
}

module.exports = { setSafeMediaHeaders, INLINE_SAFE_MIME };
