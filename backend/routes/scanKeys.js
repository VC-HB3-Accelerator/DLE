/**
 * Ключ скана блокчейна: /api/settings/scan-keys
 * Пишет то же поле deploy_params.etherscan_api_key, что и деплой книги.
 * Только «Управление настройками». Секрет наружу не отдаём — только маска.
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const encryptedDb = require('../services/encryptedDatabaseService');
const db = require('../db');
const { getStoredIndex, resetStoredIndex } = require('../services/dleHolderIndexService');
const { clearTokenHoldersCache } = require('../services/dleTokenHoldersService');
const { errorStatus } = require('../utils/publicError');

function loadPermissions() {
  try {
    return require('/app/shared/permissions');
  } catch (_) {
    return require('../../shared/permissions');
  }
}
const { PERMISSIONS } = loadPermissions();

router.use(requireAuth, requirePermission(PERMISSIONS.MANAGE_SETTINGS));

function mask(value) {
  const s = String(value || '');
  if (!s) return '';
  return s.length > 12 ? `••••${s.slice(-6)}` : '••••';
}

function rowKey(row) {
  return String(row?.etherscan_api_key || row?.etherscanApiKey || '').trim();
}

async function listDeployRows() {
  return (await encryptedDb.getData('deploy_params', {})) || [];
}

async function readKey() {
  const rows = await listDeployRows();
  for (const row of rows) {
    const key = rowKey(row);
    if (key) return key;
  }
  return '';
}

function publicState(key, rowsCount) {
  return {
    filled: Boolean(key),
    mask: mask(key),
    books: rowsCount,
  };
}

function parseChainIds(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function writeKeyToBooks(apiKey) {
  const rows = await listDeployRows();
  if (!rows.length) {
    const error = new Error('Сначала привяжите или поставьте книгу: ключ пишется в её запись');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  for (const row of rows) {
    if (!row.deployment_id) continue;
    if (!apiKey) {
      // saveData пропускает пустую строку, очистку пишем явно в то же поле.
      await db.query(
        'UPDATE deploy_params SET etherscan_api_key = NULL WHERE deployment_id = $1',
        [row.deployment_id]
      );
      continue;
    }
    await encryptedDb.saveData(
      'deploy_params',
      { etherscan_api_key: apiKey },
      { deployment_id: row.deployment_id }
    );
  }
  return rows.length;
}

async function resetEmptyHolderIndexes() {
  const rows = await listDeployRows();
  for (const row of rows) {
    const address = String(row.dle_address || '').trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) continue;
    const chainIds = [];
    const list = parseChainIds(row.supported_chain_ids || row.supportedChainIds || []);
    for (const id of list) {
      const n = Number(id);
      if (Number.isInteger(n) && n > 0 && !chainIds.includes(n)) chainIds.push(n);
    }
    const current = Number(row.current_chain_id || row.currentChainId);
    if (Number.isInteger(current) && current > 0 && !chainIds.includes(current)) chainIds.push(current);
    for (const chainId of chainIds) {
      const state = await getStoredIndex(chainId, address);
      if (state && (!state.candidates || state.candidates.length === 0)) {
        await resetStoredIndex(chainId, address);
      }
    }
  }
}

router.get('/', async (req, res) => {
  try {
    const rows = await listDeployRows();
    res.json(publicState(await readKey(), rows.length));
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) console.error('[scanKeys] read:', error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
});

router.put('/', async (req, res) => {
  try {
    const clear = Boolean(req.body?.clear);
    const incoming = String(req.body?.apiKey || '').trim();
    if (clear) {
      await writeKeyToBooks('');
    } else if (incoming) {
      if (incoming.length < 8 || incoming.length > 200) {
        return res.status(400).json({ error: 'Ключ скана слишком короткий или слишком длинный' });
      }
      await writeKeyToBooks(incoming);
      await resetEmptyHolderIndexes();
    }
    clearTokenHoldersCache();
    const rows = await listDeployRows();
    res.json(publicState(await readKey(), rows.length));
  } catch (error) {
    const status = error.status || errorStatus(error);
    if (status >= 500) console.error('[scanKeys] save:', error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
});

router.post('/test', async (req, res) => {
  try {
    const incoming = String(req.body?.apiKey || '').trim();
    const key = incoming || (await readKey());
    if (!key) {
      return res.status(400).json({ ok: false, message: 'Сначала запишите ключ скана' });
    }
    const query = new URLSearchParams({
      chainid: '1',
      module: 'proxy',
      action: 'eth_blockNumber',
      apikey: key,
    });
    const response = await fetch(`https://api.etherscan.io/v2/api?${query}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => ({}));
    const result = String(body?.result || '');
    const ok = response.ok && /^0x[0-9a-fA-F]+$/.test(result);
    res.json({
      ok,
      message: ok ? 'Ключ скана принят' : (body?.message || body?.result || 'Скан не принял ключ'),
    });
  } catch (error) {
    res.status(500).json({ ok: false, message: 'Не удалось проверить ключ скана' });
  }
});

module.exports = router;
