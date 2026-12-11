/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * SSRF-safe HTTP(S) fetch: DNS → IP check, no private targets,
 * limited redirects, size/timeout/content-type caps. Does not execute JS.
 */

const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');
const { URL } = require('url');

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const ALLOWED_PORTS = new Set([80, 443]);
const ALLOWED_CONTENT_TYPES = [
  'text/html',
  'application/xhtml+xml',
  'text/plain'
];
const BLOCKED_IPS = new net.BlockList();

[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].forEach(([address, prefix]) => BLOCKED_IPS.addSubnet(address, prefix, 'ipv4'));

[
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
].forEach(([address, prefix]) => BLOCKED_IPS.addSubnet(address, prefix, 'ipv6'));

function isPrivateOrLocalIp(ip) {
  const addr = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!addr) return true;
  if (net.isIPv4(addr)) return BLOCKED_IPS.check(addr, 'ipv4');
  if (net.isIPv6(addr)) {
    const dottedMapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (dottedMapped) return isPrivateOrLocalIp(dottedMapped[1]);
    const hexMapped = addr.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const high = Number.parseInt(hexMapped[1], 16);
      const low = Number.parseInt(hexMapped[2], 16);
      return isPrivateOrLocalIp(
        `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
      );
    }
    return BLOCKED_IPS.check(addr, 'ipv6');
  }
  return true;
}

function assertSafeUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https allowed');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL credentials are not allowed');
  }

  const port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
  if (!ALLOWED_PORTS.has(port)) {
    throw new Error(`Port ${port} is not allowed`);
  }

  const host = parsed.hostname;
  if (
    !host
    || host === 'localhost'
    || !host.includes('.')
    || /\.(localhost|local|internal|lan|home|corp)$/i.test(host)
  ) {
    throw new Error('Local hostnames are not allowed');
  }

  if (net.isIP(host) && isPrivateOrLocalIp(host)) {
    throw new Error('Private IP targets are not allowed');
  }

  return parsed;
}

async function resolveAndAssertPublic(hostname) {
  if (net.isIP(hostname)) {
    if (isPrivateOrLocalIp(hostname)) {
      throw new Error('Private IP targets are not allowed');
    }
    return [hostname];
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new Error(`DNS lookup failed: ${error.message}`);
  }

  if (!records.length) {
    throw new Error('DNS lookup returned no addresses');
  }

  for (const row of records) {
    if (isPrivateOrLocalIp(row.address)) {
      throw new Error('Host resolves to a private/local address');
    }
  }

  return records.map((r) => r.address);
}

function createSafeLookup() {
  return (hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const lookupOptions = typeof options === 'object' && options ? options : {};
    dns.lookup(hostname, { all: true, verbatim: true })
      .then((records) => {
        if (!records.length || records.some((row) => isPrivateOrLocalIp(row.address))) {
          throw new Error('Host resolves to a private/local address');
        }
        if (lookupOptions.all) return cb(null, records);
        const preferred = lookupOptions.family
          ? records.find((row) => row.family === lookupOptions.family)
          : records[0];
        if (!preferred) return cb(new Error('DNS lookup returned no compatible address'));
        return cb(null, preferred.address, preferred.family);
      })
      .catch((error) => cb(error));
  };
}

function contentTypeAllowed(contentType, allowedContentTypes = ALLOWED_CONTENT_TYPES) {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (!ct) return true; // some servers omit it
  return allowedContentTypes.some((allowed) => (
    allowed.endsWith('/')
      ? ct.startsWith(allowed)
      : ct === allowed
  ));
}

function sanitizeHeaders(headers = {}) {
  const blocked = new Set(['authorization', 'cookie', 'host', 'proxy-authorization']);
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !blocked.has(String(name).toLowerCase()))
  );
}

function fetchOnce(parsedUrl, {
  timeoutMs,
  maxBytes,
  method = 'GET',
  headers: customHeaders = {},
  allowedContentTypes = ALLOWED_CONTENT_TYPES,
  truncate = false,
  validateStatus = (status) => status >= 200 && status < 300,
  insecureTls = false,
}) {
  const lib = parsedUrl.protocol === 'https:' ? https : http;
  const headers = {
    'User-Agent': 'DLE-ContactSiteParser/1.0 (+https://hb3-accelerator.com; safe-text-fetch)',
    Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
    'Accept-Language': 'ru,en;q=0.8',
    'Accept-Encoding': 'identity',
    ...sanitizeHeaders(customHeaders),
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const req = lib.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || undefined,
        path: `${parsedUrl.pathname || '/'}${parsedUrl.search || ''}`,
        method,
        headers,
        timeout: timeoutMs,
        setHost: true,
        lookup: createSafeLookup(),
        ...(insecureTls ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        const contentType = res.headers['content-type'] || '';

        if (status >= 300 && status < 400) {
          res.resume();
          settle(resolve, {
            kind: 'redirect',
            status,
            location: location ? String(location) : null,
            contentType,
            finalUrl: parsedUrl.toString(),
            body: ''
          });
          return;
        }

        if (!validateStatus(status)) {
          res.resume();
          settle(reject, new Error(`HTTP ${status}`));
          return;
        }

        if (!contentTypeAllowed(contentType, allowedContentTypes)) {
          res.resume();
          settle(reject, new Error(`Unsupported Content-Type: ${contentType || 'unknown'}`));
          return;
        }

        const chunks = [];
        let size = 0;
        let truncated = false;

        res.on('data', (chunk) => {
          if (truncated || settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (size + buf.length > maxBytes) {
            if (!truncate) {
              req.destroy();
              settle(reject, new Error(`Response exceeds ${maxBytes} bytes`));
              return;
            }
            const remain = maxBytes - size;
            if (remain > 0) chunks.push(buf.subarray(0, remain));
            size = maxBytes;
            truncated = true;
            res.resume();
            settle(resolve, {
              kind: 'body',
              status,
              location: null,
              contentType,
              finalUrl: parsedUrl.toString(),
              body: Buffer.concat(chunks),
              truncated: true
            });
            return;
          }
          size += buf.length;
          chunks.push(buf);
        });

        res.on('end', () => {
          if (truncated || settled) return;
          settle(resolve, {
            kind: 'body',
            status,
            location: null,
            contentType,
            finalUrl: parsedUrl.toString(),
            body: Buffer.concat(chunks),
            truncated: false
          });
        });

        res.on('error', (err) => {
          if (truncated || settled) return;
          settle(reject, err);
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      settle(reject, new Error('Fetch timeout'));
    });
    req.on('error', (err) => settle(reject, err));
    req.end();
  });
}

/**
 * @param {string} url
 * @param {{ timeoutMs?: number, maxBytes?: number, maxRedirects?: number,
 * headers?: object, allowedContentTypes?: string[], truncate?: boolean,
 * validateStatus?: (status: number) => boolean, insecureTls?: boolean }} [options]
 * insecureTls — не проверять сертификат (только чтение публичного текста сайта).
 */
async function safeFetchBuffer(url, options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : DEFAULT_MAX_BYTES;
  const maxRedirects = Number.isInteger(options.maxRedirects)
    ? options.maxRedirects
    : DEFAULT_MAX_REDIRECTS;

  let current = String(url || '').trim();
  let redirects = 0;

  while (redirects <= maxRedirects) {
    const parsed = assertSafeUrl(current);
    const result = await fetchOnce(parsed, {
      timeoutMs,
      maxBytes,
      headers: options.headers,
      allowedContentTypes: options.allowedContentTypes,
      truncate: options.truncate,
      validateStatus: options.validateStatus,
      insecureTls: Boolean(options.insecureTls),
    });
    if (result.kind === 'body') {
      return {
        url: result.finalUrl,
        status: result.status,
        contentType: result.contentType,
        body: result.body,
        truncated: Boolean(result.truncated),
      };
    }

    if (!result.location) {
      throw new Error('Redirect without Location');
    }

    const next = new URL(result.location, parsed).toString();
    redirects += 1;
    if (redirects > maxRedirects) {
      throw new Error('Too many redirects');
    }
    current = next;
  }

  throw new Error('Too many redirects');
}

async function safeFetchText(url, options = {}) {
  const result = await safeFetchBuffer(url, {
    ...options,
    allowedContentTypes: options.allowedContentTypes || ALLOWED_CONTENT_TYPES,
    truncate: options.truncate !== false,
  });
  return {
    ...result,
    body: result.body.toString(options.encoding || 'utf8'),
  };
}

module.exports = {
  safeFetchBuffer,
  safeFetchText,
  assertSafeUrl,
  isPrivateOrLocalIp,
  resolveAndAssertPublic,
  createSafeLookup,
  ALLOWED_CONTENT_TYPES
};
