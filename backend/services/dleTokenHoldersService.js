/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Индекс держателей DLE строится только из событий блокчейна и current balanceOf.
 * Внутренние deploy_params не являются источником данных.
 */

const { ethers } = require('ethers');
const {
  getStoredIndex,
  saveIndexProgress,
  resetStoredIndex,
  bootstrapStoredIndex,
} = require('./dleHolderIndexService');

const HOLDER_ABI = [
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function totalSupply() external view returns (uint256)',
  'function balanceOf(address account) external view returns (uint256)',
];

const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_LOG_CHUNK = 1_500;
const BALANCE_BATCH_SIZE = 20;
const TEST_CHAIN_IDS = new Set([11155111, 17000, 84532, 80002, 421614]);

const cache = new Map();
const inflight = new Map();

function cacheTtlMs() {
  const value = Number(process.env.DLE_HOLDERS_CACHE_TTL_MS || DEFAULT_CACHE_TTL_MS);
  return Number.isFinite(value) && value >= 1_000 ? value : DEFAULT_CACHE_TTL_MS;
}

function logChunkSize() {
  const value = Number(process.env.DLE_HOLDERS_LOG_CHUNK || DEFAULT_LOG_CHUNK);
  return Number.isFinite(value) && value >= 100 ? Math.floor(value) : DEFAULT_LOG_CHUNK;
}

function configuredConfirmations(chainId) {
  try {
    const configured = JSON.parse(process.env.DLE_HOLDERS_CONFIRMATIONS_JSON || '{}');
    const value = Number(configured[String(chainId)]);
    if (Number.isInteger(value) && value >= 0) return value;
  } catch (_) {
    // Некорректная переменная окружения не должна ломать публичное чтение.
  }
  return TEST_CHAIN_IDS.has(Number(chainId)) ? 3 : 12;
}

function normalizeAddress(address) {
  return ethers.getAddress(String(address || '').trim());
}

function cacheKey(chainId, address) {
  return `${Number(chainId)}:${normalizeAddress(address).toLowerCase()}`;
}

function hasCode(code) {
  return typeof code === 'string' && code !== '0x' && code !== '0x0';
}

function errorText(error) {
  return [
    error?.error?.message,
    error?.info?.error?.message,
    error?.shortMessage,
    error?.message,
  ].filter(Boolean).join(' ');
}

function isPrunedHistoryError(error) {
  return /pruned history unavailable|historical state .* is not available|missing trie node|header not found|archive requests require a personal token|history has been pruned|state histories have not been fully indexed/i.test(errorText(error));
}

function earliestFromPrunedError(error) {
  const match = errorText(error).match(/earliest available (\d+)/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function readCodeAt(provider, address, blockTag) {
  try {
    return { pruned: false, code: await provider.getCode(address, blockTag) };
  } catch (error) {
    if (!isPrunedHistoryError(error)) throw error;
    return { pruned: true, earliest: earliestFromPrunedError(error), code: null };
  }
}

async function findEarliestAvailableBlock(provider, address, confirmedBlock) {
  const atZero = await readCodeAt(provider, address, 0);
  if (!atZero.pruned) return 0;
  if (atZero.earliest != null && atZero.earliest <= confirmedBlock) {
    const hinted = await readCodeAt(provider, address, atZero.earliest);
    if (!hinted.pruned) return atZero.earliest;
  }

  let low = 0;
  let high = confirmedBlock;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const probe = await readCodeAt(provider, address, middle);
    if (probe.pruned) low = middle + 1;
    else high = middle;
  }
  return low;
}

async function findContractCreationBlock(provider, address, confirmedBlock) {
  if (!hasCode(await provider.getCode(address, confirmedBlock))) {
    const error = new Error('По адресу нет кода DLE в подтверждённом блоке');
    error.code = 'DLE_CODE_NOT_FOUND';
    error.status = 404;
    error.expose = true;
    throw error;
  }

  const earliest = await findEarliestAvailableBlock(provider, address, confirmedBlock);
  const earliestCode = await readCodeAt(provider, address, earliest);
  if (earliestCode.pruned) {
    const error = new Error('RPC не отдаёт историю блоков для поиска создания DLE');
    error.code = 'DLE_HISTORY_PRUNED';
    throw error;
  }
  // Публичный RPC часто хранит только хвост цепи. Если код уже есть на самом раннем доступном блоке,
  // книга создана раньше окна истории: сканируем Transfer с этого окна.
  if (hasCode(earliestCode.code)) return earliest;

  let low = earliest;
  let high = confirmedBlock;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const probe = await readCodeAt(provider, address, middle);
    if (probe.pruned) {
      low = middle + 1;
      continue;
    }
    if (hasCode(probe.code)) high = middle;
    else low = middle + 1;
  }
  return low;
}

async function collectTransferCandidates(contract, fromBlock, toBlock, candidates) {
  const seen = new Map();
  if (fromBlock > toBlock) return [];
  const chunkSize = logChunkSize();
  const filter = contract.filters.Transfer();

  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = Math.min(start + chunkSize - 1, toBlock);
    let events;
    try {
      events = await contract.queryFilter(filter, start, end);
    } catch (error) {
      if (!isPrunedHistoryError(error)) throw error;
      const earliest = earliestFromPrunedError(error);
      if (earliest != null && earliest > start && earliest <= toBlock) {
        start = earliest - chunkSize;
      }
      continue;
    }
    for (const event of events) {
      const from = event.args?.from;
      const to = event.args?.to;
      for (const rawAddress of [from, to]) {
        if (!rawAddress || rawAddress === ethers.ZeroAddress) continue;
        const address = normalizeAddress(rawAddress);
        candidates.add(address);
        const key = address.toLowerCase();
        const previous = seen.get(key);
        seen.set(key, {
          address,
          firstSeenBlock: previous
            ? Math.min(previous.firstSeenBlock, Number(event.blockNumber))
            : Number(event.blockNumber),
          lastSeenBlock: previous
            ? Math.max(previous.lastSeenBlock, Number(event.blockNumber))
            : Number(event.blockNumber),
        });
      }
    }
  }
  return [...seen.values()];
}

function percentageString(balance, totalSupply) {
  if (totalSupply <= 0n) return '0.00';
  const hundredths = (balance * 10_000n) / totalSupply;
  const whole = hundredths / 100n;
  const fraction = String(hundredths % 100n).padStart(2, '0');
  return `${whole}.${fraction}`;
}

async function balancesAtBlock(contract, addresses, blockTag) {
  const rows = [];
  for (let start = 0; start < addresses.length; start += BALANCE_BATCH_SIZE) {
    const batch = addresses.slice(start, start + BALANCE_BATCH_SIZE);
    const balances = await Promise.all(
      batch.map((address) => contract.balanceOf(address, { blockTag }))
    );
    for (let index = 0; index < batch.length; index += 1) {
      const balance = balances[index];
      if (balance > 0n) rows.push({ address: batch[index], balance });
    }
  }
  return rows;
}

async function buildSnapshot({ dleAddress, provider, chainId, previous }) {
  const address = normalizeAddress(dleAddress);
  const latestBlock = await provider.getBlockNumber();
  const confirmations = configuredConfirmations(chainId);
  const confirmedBlock = Math.max(0, latestBlock - confirmations);
  const contract = new ethers.Contract(address, HOLDER_ABI, provider);
  const confirmed = await provider.getBlock(confirmedBlock);
  if (!confirmed?.hash) {
    const error = new Error('Не удалось получить подтверждённый блок');
    error.code = 'CONFIRMED_BLOCK_NOT_FOUND';
    throw error;
  }

  let state = previous;
  if (state?.lastScannedBlock != null) {
    const previousBlock = await provider.getBlock(state.lastScannedBlock);
    if (!previousBlock || previousBlock.hash !== state.lastScannedBlockHash) {
      await resetStoredIndex(chainId, address);
      state = null;
    }
  }

  if (!state) {
    state = await getStoredIndex(chainId, address);
    if (state?.lastScannedBlock != null) {
      const storedBlock = await provider.getBlock(state.lastScannedBlock);
      if (!storedBlock || storedBlock.hash !== state.lastScannedBlockHash) {
        await resetStoredIndex(chainId, address);
        state = null;
      }
    }
  }

  if (!state) {
    state = await bootstrapStoredIndex({
      chainId,
      dleAddress: address,
      confirmedBlock,
      confirmedBlockHash: confirmed.hash,
    });
  }

  if (!state) {
    const creationBlock = await findContractCreationBlock(provider, address, confirmedBlock);
    const bootstrapCandidates = new Set();
    const bootstrapRows = await collectTransferCandidates(
      contract,
      creationBlock,
      confirmedBlock,
      bootstrapCandidates
    );
    await saveIndexProgress({
      chainId,
      dleAddress: address,
      rows: bootstrapRows,
      creationBlock,
      lastScannedBlock: confirmedBlock,
      lastScannedBlockHash: confirmed.hash,
      source: 'blockchain',
    });
    state = await getStoredIndex(chainId, address);
  }

  if (!state) {
    const error = new Error('Не удалось сохранить индекс держателей DLE');
    error.code = 'HOLDER_INDEX_BOOTSTRAP_FAILED';
    throw error;
  }

  const creationBlock = state.creationBlock;
  const candidates = new Set(state?.candidates || []);
  const fromBlock = state?.lastScannedBlock != null
    ? state.lastScannedBlock + 1
    : creationBlock;

  const newRows = await collectTransferCandidates(
    contract,
    fromBlock,
    confirmedBlock,
    candidates
  );
  await saveIndexProgress({
    chainId,
    dleAddress: address,
    rows: newRows,
    creationBlock,
    lastScannedBlock: confirmedBlock,
    lastScannedBlockHash: confirmed.hash,
    source: 'blockchain',
  });

  const totalSupply = await contract.totalSupply({ blockTag: confirmedBlock });
  const current = await balancesAtBlock(contract, [...candidates], confirmedBlock);
  current.sort((left, right) => {
    if (left.balance === right.balance) return left.address.localeCompare(right.address);
    return left.balance > right.balance ? -1 : 1;
  });

  const holders = current.map((row) => ({
    address: row.address,
    balance: ethers.formatUnits(row.balance, 18),
    percentage: percentageString(row.balance, totalSupply),
  }));

  return {
    chainId: Number(chainId),
    dleAddress: address,
    creationBlock,
    blockNumber: confirmedBlock,
    lastScannedBlock: confirmedBlock,
    lastScannedBlockHash: confirmed.hash,
    confirmations,
    candidates: [...candidates],
    totalSupply: ethers.formatUnits(totalSupply, 18),
    holders,
    holdersCount: holders.length,
    source: 'blockchain',
    expiresAt: Date.now() + cacheTtlMs(),
  };
}

async function getTokenHoldersSnapshot({ dleAddress, provider, chainId }) {
  const key = cacheKey(chainId, dleAddress);
  const existing = cache.get(key);
  if (existing && existing.expiresAt > Date.now()) return existing;
  if (inflight.has(key)) return inflight.get(key);

  const job = buildSnapshot({
    dleAddress,
    provider,
    chainId,
    previous: existing || null,
  }).then((snapshot) => {
    cache.set(key, snapshot);
    return snapshot;
  }).finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, job);
  return job;
}

function clearTokenHoldersCache() {
  cache.clear();
  inflight.clear();
}

module.exports = {
  getTokenHoldersSnapshot,
  clearTokenHoldersCache,
  findContractCreationBlock,
  isPrunedHistoryError,
  percentageString,
  configuredConfirmations,
};
