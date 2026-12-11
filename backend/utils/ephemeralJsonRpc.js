/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Короткоживущий JsonRpcProvider для реалтайм balance/access:
 * staticNetwork (без вечного detectNetwork retry) + обязательный destroy.
 */

const { ethers } = require('ethers');

function normalizeChainId(chainId) {
  const n = Number(chainId);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * @param {string} rpcUrl
 * @param {number|string|null|undefined} chainId
 * @param {number} [timeoutMs]
 * @returns {import('ethers').JsonRpcProvider}
 */
function createEphemeralJsonRpcProvider(rpcUrl, chainId, timeoutMs = 10000) {
  const network = normalizeChainId(chainId);
  const provider = new ethers.JsonRpcProvider(rpcUrl, network, {
    polling: false,
    staticNetwork: true,
  });
  try {
    provider._getConnection().timeout = timeoutMs;
  } catch {
    // ignore — не все сборки ethers отдают _getConnection
  }
  return provider;
}

/** Гасит таймеры ethers (в т.ч. detectNetwork retry), безопасно при повторном вызове. */
function destroyEphemeralJsonRpcProvider(provider) {
  if (!provider) return;
  try {
    if (typeof provider.destroy === 'function') {
      provider.destroy();
    }
  } catch {
    // ignore
  }
}

/**
 * Выполнить работу с провайдером и всегда закрыть его (успех / timeout / ошибка).
 * @template T
 * @param {string} rpcUrl
 * @param {number|string|null|undefined} chainId
 * @param {number} timeoutMs
 * @param {(provider: import('ethers').JsonRpcProvider) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withEphemeralJsonRpcProvider(rpcUrl, chainId, timeoutMs, fn) {
  const provider = createEphemeralJsonRpcProvider(rpcUrl, chainId, timeoutMs);
  try {
    return await fn(provider);
  } finally {
    destroyEphemeralJsonRpcProvider(provider);
  }
}

/**
 * Promise.race с очисткой таймера. Не заменяет destroy провайдера.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} [label]
 * @returns {Promise<T>}
 */
function withRpcTimeout(promise, ms, label = 'RPC') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

module.exports = {
  createEphemeralJsonRpcProvider,
  destroyEphemeralJsonRpcProvider,
  withEphemeralJsonRpcProvider,
  withRpcTimeout,
  normalizeChainId,
};
