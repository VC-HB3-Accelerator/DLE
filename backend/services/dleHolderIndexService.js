/**
 * Восстанавливаемый индекс публичных адресов держателей DLE.
 * Индекс помогает найти адреса, но не является источником балансов или прав.
 */

const { ethers } = require('ethers');
const db = require('../db');
const dleAttachService = require('./dleAttachService');

const TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');
const ETHERSCAN_V2_API = process.env.ETHERSCAN_V2_API || 'https://api.etherscan.io/v2/api';

function normalized(value) {
  return ethers.getAddress(String(value || '').trim());
}

function addressFromTopic(topic) {
  const value = String(topic || '');
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) return null;
  const address = normalized(`0x${value.slice(-40)}`);
  return address === ethers.ZeroAddress ? null : address;
}

function blockNumber(value) {
  const parsed = typeof value === 'string' && value.startsWith('0x')
    ? Number.parseInt(value, 16)
    : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function transferRows(logs, confirmedBlock) {
  const rows = new Map();
  for (const log of logs || []) {
    const block = blockNumber(log.blockNumber);
    if (block == null || block > confirmedBlock) continue;
    for (const topic of [log.topics?.[1], log.topics?.[2]]) {
      const address = addressFromTopic(topic);
      if (!address) continue;
      const key = address.toLowerCase();
      const existing = rows.get(key);
      rows.set(key, {
        address,
        firstSeenBlock: existing ? Math.min(existing.firstSeenBlock, block) : block,
        lastSeenBlock: existing ? Math.max(existing.lastSeenBlock, block) : block,
      });
    }
  }
  return [...rows.values()];
}

async function getStoredIndex(chainId, dleAddress) {
  const address = normalized(dleAddress).toLowerCase();
  const [stateResult, holdersResult] = await Promise.all([
    db.query(
      `SELECT creation_block, last_scanned_block, last_scanned_block_hash, source
       FROM dle_holder_sync_state
       WHERE chain_id = $1 AND dle_address = $2`,
      [Number(chainId), address]
    ),
    db.query(
      `SELECT holder_address
       FROM dle_holder_index
       WHERE chain_id = $1 AND dle_address = $2
       ORDER BY holder_address`,
      [Number(chainId), address]
    ),
  ]);
  const state = stateResult.rows[0];
  if (!state) return null;
  return {
    creationBlock: state.creation_block == null ? null : Number(state.creation_block),
    lastScannedBlock: Number(state.last_scanned_block),
    lastScannedBlockHash: state.last_scanned_block_hash || null,
    source: state.source,
    candidates: holdersResult.rows.map((row) => normalized(row.holder_address)),
  };
}

async function persistRows(client, chainId, dleAddress, rows) {
  const address = normalized(dleAddress).toLowerCase();
  for (const row of rows) {
    await client.query(
      `INSERT INTO dle_holder_index
        (chain_id, dle_address, holder_address, first_seen_block, last_seen_block)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (chain_id, dle_address, holder_address) DO UPDATE SET
         first_seen_block = LEAST(dle_holder_index.first_seen_block, EXCLUDED.first_seen_block),
         last_seen_block = GREATEST(dle_holder_index.last_seen_block, EXCLUDED.last_seen_block),
         updated_at = NOW()`,
      [
        Number(chainId),
        address,
        normalized(row.address).toLowerCase(),
        Number(row.firstSeenBlock),
        Number(row.lastSeenBlock),
      ]
    );
  }
}

async function saveIndexProgress({
  chainId,
  dleAddress,
  rows,
  creationBlock,
  lastScannedBlock,
  lastScannedBlockHash,
  source,
}) {
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await persistRows(client, chainId, dleAddress, rows || []);
    await client.query(
      `INSERT INTO dle_holder_sync_state
        (chain_id, dle_address, creation_block, last_scanned_block,
         last_scanned_block_hash, source)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (chain_id, dle_address) DO UPDATE SET
         creation_block = COALESCE(EXCLUDED.creation_block, dle_holder_sync_state.creation_block),
         last_scanned_block = EXCLUDED.last_scanned_block,
         last_scanned_block_hash = EXCLUDED.last_scanned_block_hash,
         source = EXCLUDED.source,
         updated_at = NOW()`,
      [
        Number(chainId),
        normalized(dleAddress).toLowerCase(),
        creationBlock == null ? null : Number(creationBlock),
        Number(lastScannedBlock),
        lastScannedBlockHash || null,
        String(source || 'blockchain'),
      ]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function resetStoredIndex(chainId, dleAddress) {
  const address = normalized(dleAddress).toLowerCase();
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'DELETE FROM dle_holder_sync_state WHERE chain_id = $1 AND dle_address = $2',
      [Number(chainId), address]
    );
    await client.query(
      'DELETE FROM dle_holder_index WHERE chain_id = $1 AND dle_address = $2',
      [Number(chainId), address]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function fetchEtherscanTransferLogs({ chainId, dleAddress, apiKey }) {
  const query = new URLSearchParams({
    chainid: String(Number(chainId)),
    module: 'logs',
    action: 'getLogs',
    fromBlock: '0',
    toBlock: 'latest',
    address: normalized(dleAddress),
    topic0: TRANSFER_TOPIC,
    apikey: apiKey,
  });
  const response = await fetch(`${ETHERSCAN_V2_API}?${query}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Etherscan HTTP ${response.status}`);
  }
  const body = await response.json();
  if (body.status !== '1' || !Array.isArray(body.result)) {
    throw new Error(body.message || 'Etherscan не вернул историю Transfer');
  }
  if (body.result.length >= 1000) {
    throw new Error('История Transfer превышает безопасный размер одного ответа Etherscan');
  }
  return body.result;
}

async function bootstrapStoredIndex({ chainId, dleAddress, confirmedBlock, confirmedBlockHash }) {
  const deployment = await dleAttachService.findDeployRowByDleAddress(dleAddress);
  const apiKey = String(
    deployment?.etherscan_api_key || deployment?.etherscanApiKey || ''
  ).trim();
  if (!apiKey) {
    const error = new Error('Для первичного построения индекса отсутствует ключ Etherscan');
    error.code = 'HOLDER_INDEX_BOOTSTRAP_KEY_MISSING';
    throw error;
  }

  const logs = await fetchEtherscanTransferLogs({ chainId, dleAddress, apiKey });
  const rows = transferRows(logs, confirmedBlock);
  if (rows.length === 0) {
    const error = new Error('Etherscan не вернул адреса держателей DLE');
    error.code = 'HOLDER_INDEX_BOOTSTRAP_EMPTY';
    throw error;
  }
  const creationBlock = rows.reduce(
    (minimum, row) => Math.min(minimum, row.firstSeenBlock),
    confirmedBlock
  );
  await saveIndexProgress({
    chainId,
    dleAddress,
    rows,
    creationBlock,
    lastScannedBlock: confirmedBlock,
    lastScannedBlockHash: confirmedBlockHash,
    source: 'etherscan+blockchain',
  });
  return getStoredIndex(chainId, dleAddress);
}

module.exports = {
  transferRows,
  getStoredIndex,
  saveIndexProgress,
  resetStoredIndex,
  bootstrapStoredIndex,
};
