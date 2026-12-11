/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

const encryptedDb = require('./encryptedDatabaseService');
const { rpcUrlForLog } = require('../utils/rpcUrlForLog');

function normalizeNetworkId(networkId) {
  if (!networkId || typeof networkId !== 'string') return networkId;
  const v = networkId.trim().toLowerCase();
  // Common normalizations
  if (v === 'base sepolia testnet' || v === 'base sepolia') return 'base-sepolia';
  return v.replace(/\s+/g, '-');
}

async function getAllRpcProviders() {
  const providers = await encryptedDb.getData('rpc_providers', {}, null, 'id');
  return providers;
}

async function saveAllRpcProviders(rpcConfigs) {
  // Удаляем все существующие провайдеры
  await encryptedDb.deleteData('rpc_providers', {});
  
  // Сохраняем новые провайдеры
  for (const cfg of rpcConfigs) {
    await encryptedDb.saveData('rpc_providers', {
      network_id: normalizeNetworkId(cfg.networkId),
      rpc_url: cfg.rpcUrl,
      chain_id: cfg.chainId || null
    });
  }
}

async function upsertRpcProvider(cfg) {
  // Проверяем, существует ли провайдер
  const existing = await encryptedDb.getData('rpc_providers', { network_id: cfg.networkId }, 1);
  
  if (existing.length > 0) {
    // Обновляем существующий провайдер
    await encryptedDb.saveData('rpc_providers', {
      rpc_url: cfg.rpcUrl,
      chain_id: cfg.chainId || null
    }, {
      network_id: normalizeNetworkId(cfg.networkId)
    });
  } else {
    // Создаем новый провайдер
    await encryptedDb.saveData('rpc_providers', {
      network_id: normalizeNetworkId(cfg.networkId),
      rpc_url: cfg.rpcUrl,
      chain_id: cfg.chainId || null
    });
  }
}

/**
 * Добавить RPC для сети. Несколько URL на одну сеть допускаются (без дублей URL).
 * Если такой URL уже есть у этой сети, обновляется его chain_id.
 * @returns {Promise<number|null>} id обновлённой записи или null, если добавлена новая
 */
async function addRpcProvider(cfg) {
  const normId = normalizeNetworkId(cfg.networkId);
  const url = String(cfg.rpcUrl || '').trim();
  const chainId = cfg.chainId || expectedChainIdForNetworkId(normId) || null;
  const all = (await getAllRpcProviders()) || [];
  const exact = all.find(
    (p) => normalizeNetworkId(p.network_id) === normId && String(p.rpc_url || '').trim() === url
  );
  if (exact && exact.id != null) {
    await encryptedDb.saveData('rpc_providers', {
      rpc_url: url,
      chain_id: chainId
    }, { id: exact.id });
    return exact.id;
  }
  await encryptedDb.saveData('rpc_providers', {
    network_id: normId,
    rpc_url: url,
    chain_id: chainId
  });
  return null;
}

async function deleteRpcProvider(networkId) {
  await encryptedDb.deleteData('rpc_providers', { network_id: networkId });
}

/** Удалить одну строку RPC по id (когда у сети несколько URL). */
async function deleteRpcProviderById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    throw new Error('Некорректный ID RPC провайдера');
  }
  await encryptedDb.deleteData('rpc_providers', { id: numId });
}

async function resolveRpcForNetwork(network) {
  const key = String(network || '').trim();
  const list = (await getAllRpcProviders()) || [];
  const pick = (p) =>
    p && p.rpc_url
      ? { rpcUrl: p.rpc_url, chainId: Number(p.chain_id) || null, networkId: p.network_id }
      : null;

  if (!key) {
    return { rpcUrl: null, chainId: null, networkId: null };
  }

  const byNetworkId = list.find(
    (p) => p.network_id && normalizeNetworkId(p.network_id) === normalizeNetworkId(key)
  );
  if (byNetworkId) return pick(byNetworkId);

  const asNum = Number(key);
  if (Number.isInteger(asNum) && asNum > 0) {
    const byChain = list.find((p) => Number(p.chain_id) === asNum);
    if (byChain) return pick(byChain);
  }

  const namedUrl = await getRpcUrlByNetworkId(key);
  if (namedUrl) {
    const named = list.find((p) => p.rpc_url === namedUrl);
    return pick(named) || { rpcUrl: namedUrl, chainId: null, networkId: key };
  }

  return { rpcUrl: null, chainId: null, networkId: key };
}

async function getRpcUrlByNetworkId(networkId) {
  // Сначала пробуем точное совпадение (для обратной совместимости)
  let providers = await encryptedDb.getData('rpc_providers', { network_id: networkId }, 1);
  if (providers.length > 0) return providers[0].rpc_url || null;
  // Затем ищем по нормализованному ключу среди всех записей
  const all = await encryptedDb.getData('rpc_providers', {}, null, 'id');
  const norm = normalizeNetworkId(networkId);
  const found = all.find(p => normalizeNetworkId(p.network_id) === norm);
  return found ? found.rpc_url : null;
}

function providersForChain(all, chainId) {
  const cid = Number(chainId);
  if (!Number.isInteger(cid) || cid <= 0) return [];
  return (all || []).filter((p) => Number(p.chain_id) === cid && p.rpc_url);
}

/** chainId → последний удачный RPC (чтобы не платить timeout на мёртвом #1 каждый раз). */
const preferredRpcByChain = new Map();
const PREFERRED_RPC_TTL_MS = 5 * 60 * 1000;

function rememberPreferredRpc(chainId, rpcUrl) {
  const cid = Number(chainId);
  if (!Number.isInteger(cid) || cid <= 0 || !rpcUrl) return;
  preferredRpcByChain.set(cid, { url: String(rpcUrl), until: Date.now() + PREFERRED_RPC_TTL_MS });
}

function orderRpcUrls(chainId, urls) {
  const list = [...new Set((urls || []).filter(Boolean).map(String))];
  if (list.length <= 1) return list;
  const cid = Number(chainId);
  const pref = Number.isInteger(cid) ? preferredRpcByChain.get(cid) : null;
  if (!pref || pref.until <= Date.now() || !list.includes(pref.url)) return list;
  return [pref.url, ...list.filter((u) => u !== pref.url)];
}

function uniqueRpcUrls(providers) {
  const out = [];
  const seen = new Set();
  for (const p of providers || []) {
    const url = p && p.rpc_url ? String(p.rpc_url).trim() : '';
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function collectRpcErrorText(error) {
  const parts = [];
  let cur = error;
  for (let depth = 0; cur && depth < 5; depth += 1) {
    if (typeof cur === 'string') {
      parts.push(cur);
      break;
    }
    if (cur.code) parts.push(String(cur.code));
    if (cur.shortMessage) parts.push(String(cur.shortMessage));
    if (cur.message) parts.push(String(cur.message));
    cur = cur.cause;
  }
  return parts.join(' ').toLowerCase();
}

function isRetryableRpcError(error) {
  const msg = collectRpcErrorText(error);
  if (!msg) return false;
  return (
    msg.includes('timeout')
    || msg.includes('timed out')
    || msg.includes('fetch failed')
    || msg.includes('bad port')
    || msg.includes('econnrefused')
    || msg.includes('enotfound')
    || msg.includes('etimedout')
    || msg.includes('econnreset')
    || msg.includes('eai_again')
    || msg.includes('und_err_connect')
    || msg.includes('network')
    || msg.includes('503')
    || msg.includes('502')
    || msg.includes('429')
    || msg.includes('bad response')
    || msg.includes('server error')
  );
}

/**
 * Все RPC URL для chain_id из настроек (порядок как в БД, без дублей).
 * Публичный адрес сюда НЕ добавляется: используются только RPC, добавленные в настройках
 * (политика B, как в DLE). Публичный адрес отдаётся только для показа через getPublicRpcFallback.
 * @returns {Promise<string[]>}
 */
async function getRpcUrlsByChainId(chainId) {
  const cid = Number(chainId);
  if (!Number.isInteger(cid) || cid <= 0) return [];
  const all = (await getAllRpcProviders()) || [];
  const matched = providersForChain(all, cid);
  return orderRpcUrls(cid, uniqueRpcUrls(matched));
}

async function getRpcUrlByChainId(chainId) {
  const cid = Number(chainId);
  const urls = await getRpcUrlsByChainId(cid);
  console.log(
    `[RPC Service] Поиск RPC URL для chain_id: ${chainId}; кандидатов: ${urls.length}`
  );
  if (urls.length > 0) {
    console.log(`[RPC Service] Берём RPC URL #1 из ${urls.length} для chain_id ${cid}`);
    return urls[0];
  }
  console.log(`[RPC Service] RPC URL для chain_id ${cid} не найден`);
  return null;
}

/**
 * Несколько URL для сети токена (по network_id и/или chain_id той же сети).
 * @returns {Promise<{ rpcUrls: string[], chainId: number|null, networkId: string|null }>}
 */
async function resolveRpcUrlsForNetwork(network) {
  const single = await resolveRpcForNetwork(network);
  const cid = single.chainId != null ? Number(single.chainId) : null;
  let urls = [];
  if (Number.isInteger(cid) && cid > 0) {
    urls = await getRpcUrlsByChainId(cid);
  }
  if (single.rpcUrl && !urls.includes(single.rpcUrl)) {
    urls = [single.rpcUrl, ...urls];
  }
  return {
    rpcUrls: orderRpcUrls(cid, urls),
    chainId: Number.isInteger(cid) && cid > 0 ? cid : null,
    networkId: single.networkId || null,
  };
}

/**
 * Выполнить fn(rpcUrl) по списку URL; при timeout/сети — следующий; удачный URL кэшируется.
 * @template T
 * @param {{ chainId?: number|null, network?: string|null, rpcUrls?: string[] }} opts
 * @param {(rpcUrl: string) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withRpcFailover(opts, fn) {
  let chainId = opts && opts.chainId != null ? Number(opts.chainId) : null;
  if (!Number.isInteger(chainId) || chainId <= 0) chainId = null;
  let urls = Array.isArray(opts && opts.rpcUrls) ? opts.rpcUrls.filter(Boolean) : [];

  if (!urls.length && opts && opts.network) {
    const resolved = await resolveRpcUrlsForNetwork(opts.network);
    urls = resolved.rpcUrls || [];
    if (!chainId && resolved.chainId) chainId = resolved.chainId;
  }
  if (!urls.length && chainId) {
    urls = await getRpcUrlsByChainId(chainId);
  }
  urls = orderRpcUrls(chainId, urls);
  if (!urls.length) {
    throw new Error(chainId ? `RPC URL missing for chainId ${chainId}` : 'RPC URL missing');
  }

  let lastError = null;
  for (let i = 0; i < urls.length; i += 1) {
    const rpcUrl = urls[i];
    try {
      const result = await fn(rpcUrl);
      rememberPreferredRpc(chainId, rpcUrl);
      if (i > 0) {
        console.warn(
          `[RPC Service] failover ok chain=${chainId || '?'} after ${i} fail(s) → ${rpcUrlForLog(rpcUrl)}`
        );
      }
      return result;
    } catch (error) {
      lastError = error;
      const retry = i < urls.length - 1 && isRetryableRpcError(error);
      console.warn(
        `[RPC Service] RPC fail chain=${chainId || '?'} url=${rpcUrlForLog(rpcUrl)}: ${error.message || error}`
        + (retry ? ' → next' : '')
      );
      if (!retry) throw error;
    }
  }
  throw lastError || new Error('RPC failover exhausted');
}

/** Совпадает с useBlockchainNetworks.js / dleAttachService NETWORK_CHAIN_FALLBACK. */
const EXPECTED_CHAIN_BY_NETWORK_ID = {
  ethereum: 1,
  bsc: 56,
  polygon: 137,
  arbitrum: 42161,
  optimism: 10,
  avalanche: 43114,
  gnosis: 100,
  celo: 42220,
  fantom: 250,
  harmony: 1666600000,
  metis: 1088,
  aurora: 1313161554,
  cronos: 25,
  sepolia: 11155111,
  goerli: 5,
  holesky: 17000,
  'bsc-testnet': 97,
  mumbai: 80001,
  'polygon-amoy': 80002,
  'arbitrum-goerli': 421613,
  'arbitrum-sepolia': 421614,
  'optimism-goerli': 420,
  'fantom-testnet': 4002,
  'base-sepolia': 84532,
  localhost: 31337,
  ganache: 1337,
};

const PUBLIC_RPC_BY_CHAIN_ID = Object.freeze({
  1: 'https://ethereum.publicnode.com',
  10: 'https://mainnet.optimism.io',
  25: 'https://evm.cronos.org',
  56: 'https://bsc-dataseed.binance.org',
  100: 'https://rpc.gnosischain.com',
  137: 'https://polygon-bor-rpc.publicnode.com',
  250: 'https://rpcapi.fantom.network',
  8453: 'https://mainnet.base.org',
  42161: 'https://arb1.arbitrum.io/rpc',
  42220: 'https://forno.celo.org',
  43114: 'https://api.avax.network/ext/bc/C/rpc',
  17000: 'https://ethereum-holesky.publicnode.com',
  84532: 'https://sepolia.base.org',
  421614: 'https://sepolia-rollup.arbitrum.io/rpc',
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
});

function getPublicRpcFallback(chainId) {
  const cid = Number(chainId);
  return Number.isInteger(cid) ? PUBLIC_RPC_BY_CHAIN_ID[cid] || null : null;
}

function expectedChainIdForNetworkId(networkId) {
  const key = normalizeNetworkId(String(networkId || ''));
  if (!key || key === 'custom') return null;
  const mapped = EXPECTED_CHAIN_BY_NETWORK_ID[key];
  return mapped != null ? Number(mapped) : null;
}

class RpcChainMismatchError extends Error {
  constructor(expected, actual) {
    super(
      `RPC для сети ${expected} отвечает сетью ${actual}. Проверьте URL в настройках RPC.`
    );
    this.name = 'RpcChainMismatchError';
    this.code = 'RPC_CHAIN_MISMATCH';
    this.expected = Number(expected);
    this.actual = Number(actual);
  }
}

async function readNodeChainId(rpcUrl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: ctrl.signal,
    });
    const json = await res.json();
    if (!json.result) {
      throw new Error(json.error?.message || 'eth_chainId пустой');
    }
    return parseInt(json.result, 16);
  } finally {
    clearTimeout(timer);
  }
}

/** URL из БД/failover только если узел eth_chainId совпадает с запрошенной сетью. */
async function getVerifiedRpcUrlByChainId(chainId) {
  const urls = await getRpcUrlsByChainId(chainId);
  if (!urls.length) return null;
  let lastMismatch = null;
  for (const url of urls) {
    try {
      const actual = await readNodeChainId(url);
      if (actual !== Number(chainId)) {
        console.error(
          `[RPC Service] Несовпадение chain_id: ожидали ${chainId}, узел ${actual} (${rpcUrlForLog(url)})`
        );
        lastMismatch = new RpcChainMismatchError(chainId, actual);
        continue;
      }
      rememberPreferredRpc(chainId, url);
      return url;
    } catch (error) {
      if (!isRetryableRpcError(error)) throw error;
      console.warn(`[RPC Service] eth_chainId fail ${rpcUrlForLog(url)}: ${error.message || error}`);
    }
  }
  if (lastMismatch) throw lastMismatch;
  return null;
}

async function getEtherscanApiUrlByChainId(chainId) {
  const cid = Number(chainId);
  const all = (await getAllRpcProviders()) || [];
  const matched = (all || []).filter((p) => Number(p.chain_id) === cid);
  console.log(
    `[RPC Service] Поиск Etherscan API URL для chain_id: ${chainId}; в БД провайдеров: ${all.length}, для этой сети: ${matched.length}`
  );
  if (matched.length > 0) {
    console.log(`[RPC Service] Найден Etherscan API URL: ${matched[0].etherscan_api_url || 'НЕТ'}`);
  } else {
    console.log(`[RPC Service] Etherscan API URL для chain_id ${cid} не найден`);
  }
  return matched[0]?.etherscan_api_url || null;
}

module.exports = {
  getAllRpcProviders,
  saveAllRpcProviders,
  upsertRpcProvider,
  addRpcProvider,
  deleteRpcProvider,
  deleteRpcProviderById,
  getRpcUrlByNetworkId,
  getRpcUrlByChainId,
  getRpcUrlsByChainId,
  getVerifiedRpcUrlByChainId,
  getPublicRpcFallback,
  expectedChainIdForNetworkId,
  RpcChainMismatchError,
  resolveRpcForNetwork,
  resolveRpcUrlsForNetwork,
  withRpcFailover,
  isRetryableRpcError,
  getEtherscanApiUrlByChainId,
  normalizeNetworkId,
}; 