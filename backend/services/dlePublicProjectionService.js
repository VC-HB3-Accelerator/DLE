/**
 * Публичная проекция DLE.
 * База используется только как индекс chainId + address; возвращаемые поля читаются из блокчейна.
 */

const { ethers } = require('ethers');
const { resolveDleProvider } = require('./dleNetworkResolveService');
const { configuredConfirmations } = require('./dleTokenHoldersService');
const { DLE_GET_DLE_INFO } = require('../constants/dleReadAbi');
const logger = require('../utils/logger');

const PUBLIC_DLE_ABI = [
  DLE_GET_DLE_INFO,
  'function quorumPercentage() external view returns (uint256)',
  'function logoURI() external view returns (string)',
  'function getSupportedChainCount() external view returns (uint256)',
  'function getSupportedChainId(uint256 index) external view returns (uint256)',
  'function peerContracts(uint256 chainId) external view returns (address)',
];

const CACHE_TTL_MS = 60_000;
const cache = new Map();
const inflight = new Map();

function validAddress(value) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(value || '').trim());
}

function validChainId(value) {
  const chainId = Number(value);
  return Number.isInteger(chainId) && chainId > 0;
}

function rowIndexCandidates(row) {
  const rows = row?.networks || row?.deployedNetworks || [];
  const candidates = rows
    .filter((item) => validAddress(item?.address) && validChainId(item?.chainId))
    .map((item) => ({
      chainId: Number(item.chainId),
      address: ethers.getAddress(item.address),
    }));

  if (
    candidates.length === 0
    && validAddress(row?.dleAddress)
    && validChainId(row?.currentChainId)
  ) {
    candidates.push({
      chainId: Number(row.currentChainId),
      address: ethers.getAddress(row.dleAddress),
    });
  }

  const seen = new Set();
  return candidates.filter((item) => {
    const key = `${item.chainId}:${item.address.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function readSupportedNetworks(contract, primaryChainId, primaryAddress, blockTag) {
  let count = 0;
  try {
    count = Number(await contract.getSupportedChainCount({ blockTag }));
  } catch (_) {
    count = 0;
  }

  const networks = [];
  for (let index = 0; index < count; index += 1) {
    const chainId = Number(await contract.getSupportedChainId(index, { blockTag }));
    if (!validChainId(chainId)) continue;
    let address = ethers.ZeroAddress;
    try {
      address = await contract.peerContracts(chainId, { blockTag });
    } catch (_) {
      address = ethers.ZeroAddress;
    }
    if ((!address || address === ethers.ZeroAddress) && chainId === Number(primaryChainId)) {
      address = primaryAddress;
    }
    if (validAddress(address) && address !== ethers.ZeroAddress) {
      networks.push({ chainId, address: ethers.getAddress(address) });
    }
  }

  if (!networks.some((item) => item.chainId === Number(primaryChainId))) {
    networks.push({
      chainId: Number(primaryChainId),
      address: ethers.getAddress(primaryAddress),
    });
  }

  networks.sort((left, right) => left.chainId - right.chainId);
  return networks;
}

async function readPublicProjection(candidate) {
  const key = `${candidate.chainId}:${candidate.address.toLowerCase()}`;
  const existing = cache.get(key);
  if (existing && existing.expiresAt > Date.now()) return existing.data;
  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    const { provider, chainId } = await resolveDleProvider(candidate.address, {
      preferChainId: candidate.chainId,
      extraChainIds: [candidate.chainId],
    });
    const latestBlock = await provider.getBlockNumber();
    const confirmations = configuredConfirmations(chainId);
    const blockNumber = Math.max(0, latestBlock - confirmations);
    const contract = new ethers.Contract(candidate.address, PUBLIC_DLE_ABI, provider);

    const [info, quorum] = await Promise.all([
      contract.getDLEInfo({ blockTag: blockNumber }),
      contract.quorumPercentage({ blockTag: blockNumber }),
    ]);
    let logoURI = '';
    try {
      logoURI = await contract.logoURI({ blockTag: blockNumber });
    } catch (_) {
      logoURI = '';
    }

    const supportedChains = await readSupportedNetworks(
      contract,
      chainId,
      candidate.address,
      blockNumber
    );
    const activityCodes = Array.from(info.okvedCodes || []).map(String);
    const data = {
      chainId: Number(chainId),
      address: ethers.getAddress(candidate.address),
      name: info.name,
      symbol: info.symbol,
      logoURI,
      location: info.location,
      coordinates: info.coordinates,
      jurisdiction: Number(info.jurisdiction),
      activityCodes,
      kpp: Number(info.kpp),
      creationTimestamp: Number(info.creationTimestamp),
      isActive: Boolean(info.isActive),
      quorumPercentage: Number(quorum),
      supportedChains,
      source: 'blockchain',
      blockNumber,
    };

    cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, job);
  return job;
}

async function buildPublicDleList(deploymentRows) {
  const projections = [];
  for (const row of deploymentRows || []) {
    const candidates = rowIndexCandidates(row);
    const settled = await Promise.allSettled(
      candidates.map((candidate) => readPublicProjection(candidate))
    );

    const rowProjections = [];
    settled.forEach((result, index) => {
      const candidate = candidates[index];
      if (result.status === 'fulfilled' && result.value) {
        rowProjections.push(result.value);
      } else if (result.status === 'rejected') {
        logger.warn(
          `[dlePublicProjection] ${candidate.chainId}:${candidate.address}: ${result.reason?.message || result.reason}`
        );
      }
    });

    if (rowProjections.length === 0) continue;

    // Основная запись — первая ответившая сеть (как раньше: порядок из deploy_result)
    const primary = rowProjections[0];

    const chainsById = new Map();
    for (const item of rowProjections) {
      chainsById.set(item.chainId, {
        chainId: item.chainId,
        address: item.address,
      });
      for (const net of item.supportedChains || []) {
        if (!chainsById.has(net.chainId)) {
          chainsById.set(net.chainId, {
            chainId: net.chainId,
            address: net.address,
          });
        }
      }
    }

    const mergedChains = Array.from(chainsById.values()).sort(
      (left, right) => left.chainId - right.chainId
    );

    projections.push({
      ...primary,
      supportedChains: mergedChains,
    });
  }

  const seen = new Set();
  return projections.filter((item) => {
    const addresses = item.supportedChains
      .map((network) => network.address.toLowerCase())
      .sort()
      .join(',');
    const key = addresses || item.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function clearPublicDleCache() {
  cache.clear();
  inflight.clear();
}

module.exports = {
  buildPublicDleList,
  readPublicProjection,
  rowIndexCandidates,
  clearPublicDleCache,
};
