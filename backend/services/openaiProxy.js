/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Исходящий прокси для OpenAI: BlancVPN (SOCKS через Xray) или ручной HTTP/SOCKS.
 */

const OpenAI = require('openai');
const { ProxyAgent, fetch: undiciFetch } = require('undici');
const logger = require('../utils/logger');
const blancVpnService = require('./blancVpnService');

function normalizeProxyUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    return `http://${s}`;
  }
  return s;
}

function hasBlanc(settings) {
  return Boolean(settings?.proxy_enabled)
    && Boolean(String(settings?.blanc_subscription_url || '').trim());
}

function hasManualProxy(settings) {
  return Boolean(settings?.proxy_enabled)
    && Boolean(String(settings?.proxy_url || '').trim())
    && !blancVpnService.isBlancSubscriptionUrl(settings.proxy_url);
}

function isProxyEnabled(settings) {
  return hasBlanc(settings) || hasManualProxy(settings);
}

function resolveActiveProxyUrl(settings) {
  if (hasBlanc(settings)) return blancVpnService.getSocksUrl();
  if (hasManualProxy(settings)) return assertManualProxyUrl(settings.proxy_url);
  return null;
}

function resolveOutboundProxyUrl(settings) {
  return resolveActiveProxyUrl(settings);
}

function assertManualProxyUrl(raw) {
  const proxyUrl = normalizeProxyUrl(raw);
  if (!proxyUrl) {
    const err = new Error('Укажите URL прокси');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  let parsed;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    const err = new Error('Некорректный URL прокси');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const proto = parsed.protocol.replace(':', '').toLowerCase();
  const allowed = new Set(['http', 'https', 'socks', 'socks4', 'socks5', 'socks5h']);
  if (!allowed.has(proto)) {
    const err = new Error('Прокси: только http(s):// или socks5://');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  if (!parsed.hostname) {
    const err = new Error('В URL прокси нет хоста');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  return proxyUrl;
}

function isSocks(proxyUrl) {
  const proto = new URL(proxyUrl).protocol.replace(':', '').toLowerCase();
  return proto.startsWith('socks');
}

function buildSocksAgent(proxyUrl) {
  // eslint-disable-next-line global-require
  const { SocksProxyAgent } = require('socks-proxy-agent');
  return new SocksProxyAgent(proxyUrl);
}

/**
 * Agent / options for Telegraf (same outbound proxy as OpenAI).
 * @returns {{ telegram?: { agent: object, attachmentAgent: object }, mode: 'blanc'|'manual'|'direct', proxyHost?: string }}
 */
function resolveTelegrafOutbound(settings) {
  const proxyUrl = resolveActiveProxyUrl(settings);
  if (!proxyUrl) {
    return { mode: 'direct' };
  }
  if (!isSocks(proxyUrl)) {
    // Telegraf v4 path uses node-fetch + http(s).Agent; SOCKS is the Blanc path we support.
    logger.warn('[openaiProxy] Non-SOCKS proxy ignored for Telegraf; use Blanc SOCKS');
    return { mode: 'direct' };
  }
  const agent = buildSocksAgent(proxyUrl);
  return {
    mode: hasBlanc(settings) ? 'blanc' : 'manual',
    proxyHost: new URL(proxyUrl).host,
    telegram: { agent, attachmentAgent: agent },
  };
}

function applyProxyToOpenAIOpts(opts, proxyUrl) {
  if (isSocks(proxyUrl)) {
    opts.httpAgent = buildSocksAgent(proxyUrl);
  } else {
    const dispatcher = new ProxyAgent(proxyUrl);
    opts.fetch = (url, init = {}) => undiciFetch(url, { ...init, dispatcher });
  }
}

/**
 * OpenAI SDK-клиент с опциональным прокси из ai_providers_settings.
 */
let proxyCache = { at: 0, url: null };

function invalidateProxyCache() {
  proxyCache = { at: 0, url: null };
}

async function loadActiveProxyUrl() {
  const now = Date.now();
  if (proxyCache.at && now - proxyCache.at < 15000) return proxyCache.url;
  let url = null;
  try {
    const settings = await require('./aiProviderSettingsService').getProviderSettings('openai');
    url = resolveActiveProxyUrl(settings);
  } catch (error) {
    logger.warn('[openaiProxy] vpn settings:', error.message);
    url = null;
  }
  proxyCache = { at: now, url };
  return url;
}

async function applyActiveProxy(opts) {
  const proxyUrl = await loadActiveProxyUrl();
  if (!proxyUrl) return opts;
  applyProxyToOpenAIOpts(opts, proxyUrl);
  logger.info('[openaiProxy] client via proxy', {
    protocol: new URL(proxyUrl).protocol,
    host: new URL(proxyUrl).host
  });
  return opts;
}

async function externalFetch(url, init = {}) {
  const proxyUrl = await loadActiveProxyUrl();
  if (!proxyUrl) return fetch(url, init);
  if (isSocks(proxyUrl)) {
    // eslint-disable-next-line global-require
    const nodeFetch = require('node-fetch');
    return nodeFetch(url, { ...init, agent: buildSocksAgent(proxyUrl) });
  }
  const dispatcher = new ProxyAgent(proxyUrl);
  return undiciFetch(url, { ...init, dispatcher });
}

async function websocketAgent() {
  const proxyUrl = await loadActiveProxyUrl();
  if (!proxyUrl || !isSocks(proxyUrl)) return null;
  return buildSocksAgent(proxyUrl);
}

async function createAnthropicClient(options = {}) {
  // eslint-disable-next-line global-require
  const Anthropic = require('@anthropic-ai/sdk');
  const proxyUrl = await loadActiveProxyUrl();
  const opts = { ...options };
  if (proxyUrl) {
    opts.fetch = (url, init) => externalFetch(url, init);
  }
  return new Anthropic(opts);
}

function wrapGoogleClient(ai) {
  const client = ai?.apiClient;
  if (!client || typeof client.apiCall !== 'function' || client.__b2ProxyWrapped) return ai;
  const orig = client.apiCall.bind(client);
  client.apiCall = async (url, requestInit) => {
    const proxyUrl = await loadActiveProxyUrl();
    if (!proxyUrl) return orig(url, requestInit);
    return externalFetch(url, requestInit).catch((e) => {
      throw new Error(`exception ${e} sending request`);
    });
  };
  client.__b2ProxyWrapped = true;
  return ai;
}

function installOrchestratorFetch() {
  const fs = require('fs');
  const path = require('path');
  const candidates = [
    '/host-project/orchestrator/runtime/outboundFetch.js',
    path.join(__dirname, '../../orchestrator/runtime/outboundFetch.js'),
  ];
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) return;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const mod = require(hit);
  if (typeof mod.setOutboundFetch === 'function') mod.setOutboundFetch(externalFetch);
}

async function createOpenAIClient(settings, extra = {}) {
  if (!settings?.api_key) {
    const err = new Error('OpenAI API key не настроен');
    err.status = 400;
    err.expose = true;
    err.code = 'OPENAI_KEY_MISSING';
    throw err;
  }

  const opts = {
    apiKey: settings.api_key,
    baseURL: settings.base_url || undefined,
    ...extra
  };

  const proxyUrl = resolveActiveProxyUrl(settings) || await loadActiveProxyUrl();
  if (proxyUrl) {
    applyProxyToOpenAIOpts(opts, proxyUrl);
    logger.info('[openaiProxy] OpenAI client via proxy', {
      mode: hasBlanc(settings) ? 'blanc' : 'manual',
      protocol: new URL(proxyUrl).protocol,
      host: new URL(proxyUrl).host
    });
  }

  return new OpenAI(opts);
}

/**
 * fetch с тем же прокси (Realtime и прочие прямые HTTP-вызовы).
 */
async function proxiedFetch(url, init) {
  return externalFetch(url, init);
}

module.exports = {
  normalizeProxyUrl,
  isProxyEnabled,
  assertProxyUrl: assertManualProxyUrl,
  assertManualProxyUrl,
  resolveOutboundProxyUrl,
  resolveActiveProxyUrl,
  resolveTelegrafOutbound,
  invalidateProxyCache,
  loadActiveProxyUrl,
  applyActiveProxy,
  externalFetch,
  websocketAgent,
  createAnthropicClient,
  wrapGoogleClient,
  installOrchestratorFetch,
  createOpenAIClient,
  proxiedFetch
};
