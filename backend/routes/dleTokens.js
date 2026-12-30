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

const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const { resolveDleProvider } = require('../services/dleNetworkResolveService');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');
const {
  fetchGovernanceParams,
} = require('../services/dleReaderResolveService');
const {
  getTokenHoldersSnapshot,
  isPrunedHistoryError,
  configuredConfirmations,
} = require('../services/dleTokenHoldersService');

// Получить баланс токенов
router.post('/get-token-balance', async (req, res) => {
  try {
    const { dleAddress, account, chainId: preferChainId } = req.body;

    if (!dleAddress || !account) {
      return res.status(400).json({
        success: false,
        error: 'Адрес DLE и адрес аккаунта обязательны',
      });
    }

    const { provider } = await resolveDleProvider(dleAddress, { preferChainId });
    const dle = new ethers.Contract(
      dleAddress,
      ['function balanceOf(address account) external view returns (uint256)'],
      provider
    );
    const balance = await dle.balanceOf(account);

    res.json({
      success: true,
      data: {
        account,
        balance: ethers.formatUnits(balance, 18),
      },
    });
  } catch (error) {
    console.error('[DLE Tokens] Ошибка при получении баланса токенов:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка при получении баланса токенов',
    });
  }
});

// Получить общее предложение токенов (через DLEReader.getGovernanceParams)
router.post('/get-total-supply', async (req, res) => {
  try {
    const { dleAddress, chainId: preferChainId } = req.body;

    if (!dleAddress) {
      return res.status(400).json({
        success: false,
        error: 'Адрес DLE обязателен',
      });
    }

    console.log(`[DLE Tokens] Получение totalSupply (Reader) для DLE: ${dleAddress}`);

    const { provider, chainId } = await resolveDleProvider(dleAddress, { preferChainId });
    const params = await fetchGovernanceParams({
      dleAddress,
      provider,
      chainId,
    });

    res.json({
      success: true,
      data: {
        totalSupply: ethers.formatUnits(params.totalSupply, 18),
        readerAddress: params.readerAddress,
        chainId: params.chainId,
      },
    });
  } catch (error) {
    console.error('[DLE Tokens] Ошибка при получении общего предложения токенов:', error);
    const status = errorStatus(error);
    res.status(status).json({
      success: false,
      error: publicErrorMessage(error, 'Ошибка при получении общего предложения токенов', status),
      code: error.code || undefined,
    });
  }
});

// Получить текущих держателей: все Transfer от блока создания + balanceOf на подтверждённом блоке.
router.post('/get-token-holders', async (req, res) => {
  try {
    const { dleAddress, offset = 0, limit = 10, chainId: preferChainId } = req.body;

    if (!dleAddress) {
      return res.status(400).json({
        success: false,
        error: 'Адрес DLE обязателен',
      });
    }

    console.log(`[DLE Tokens] Получение держателей токенов для DLE: ${dleAddress}`);

    const { provider, chainId } = await resolveDleProvider(dleAddress, { preferChainId });
    let snapshot;
    try {
      snapshot = await getTokenHoldersSnapshot({ dleAddress, provider, chainId });
    } catch (holdersError) {
      if (!isPrunedHistoryError(holdersError)) throw holdersError;
      console.error(
        '[DLE Tokens] История держателей недоступна на этом RPC, отдаём пустой список:',
        holdersError.message
      );
      let totalSupply = '0';
      try {
        const supply = await new ethers.Contract(
          dleAddress,
          ['function totalSupply() view returns (uint256)'],
          provider
        ).totalSupply();
        totalSupply = ethers.formatUnits(supply, 18);
      } catch (_) {}
      let blockNumber = null;
      try {
        blockNumber = await provider.getBlockNumber();
      } catch (_) {}
      snapshot = {
        chainId,
        dleAddress,
        blockNumber,
        confirmations: configuredConfirmations(chainId),
        totalSupply,
        holders: [],
        holdersCount: 0,
        source: 'blockchain',
      };
    }

    const start = Math.max(0, Number(offset) || 0);
    const lim = Math.min(200, Math.max(1, Number(limit) || 10));
    const paginatedHolders = snapshot.holders.slice(start, start + lim);

    console.log(`[DLE Tokens] Найдено держателей токенов: ${snapshot.holdersCount}`);

    res.json({
      success: true,
      data: {
        chainId: snapshot.chainId,
        dleAddress: snapshot.dleAddress,
        blockNumber: snapshot.blockNumber,
        confirmations: snapshot.confirmations,
        totalSupply: snapshot.totalSupply,
        holders: paginatedHolders,
        holdersCount: snapshot.holdersCount,
        total: snapshot.holdersCount,
        offset: start,
        limit: lim,
        source: snapshot.source,
      },
    });
  } catch (error) {
    console.error('[DLE Tokens] Ошибка при получении держателей токенов:', error);
    const status = errorStatus(error);
    res.status(status).json({
      success: false,
      error: publicErrorMessage(error, 'Ошибка при получении держателей токенов', status),
      code: error.code || undefined,
    });
  }
});

module.exports = router;
