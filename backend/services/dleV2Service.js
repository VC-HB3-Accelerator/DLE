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

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { ethers } = require('ethers');
const logger = require('../utils/logger');
const { getRpcUrlByChainId } = require('./rpcProviderService');
// ContractVerificationService удален - используем Hardhat verify
const DeployParamsService = require('./deployParamsService');
// verificationStore удален - используем Hardhat verify

/**
 * Сервис для управления DLE v2 (Digital Legal Entity)
 * Современный подход с единым контрактом и базой данных
 */
class DLEV2Service {
  constructor() {
    this.deployParamsService = new DeployParamsService();
  }

  /**
   * Валидирует параметры DLE
   * @param {Object} params - Параметры для валидации
   */
  validateDLEParams(params) {
    const required = ['name', 'symbol', 'location', 'jurisdiction', 'quorumPercentage'];
    const missing = required.filter(field => !params[field]);

    if (missing.length > 0) {
      throw new Error(`Отсутствуют обязательные поля: ${missing.join(', ')}`);
    }

    if (params.quorumPercentage < 1 || params.quorumPercentage > 100) {
      throw new Error('Кворум должен быть от 1 до 100 процентов');
    }

    if (!params.initialPartners || params.initialPartners.length === 0) {
      throw new Error('Необходимо указать хотя бы одного партнера');
    }

    if (!params.initialAmounts || params.initialAmounts.length === 0) {
      throw new Error('Необходимо указать начальные суммы для партнеров');
    }

    if (params.initialPartners.length !== params.initialAmounts.length) {
      throw new Error('Количество партнеров должно совпадать с количеством сумм');
    }

    if (!params.supportedChainIds || params.supportedChainIds.length === 0) {
      throw new Error('Необходимо указать поддерживаемые сети');
    }
  }

  /**
   * Сохраняет данные DLE в файловую систему
   * @param {Object} dleData - Данные DLE для сохранения
   */
  saveDLEData(dleData) {
    try {
      const dlesDir = path.join(__dirname, '../contracts-data/dles');
      
      if (!fs.existsSync(dlesDir)) {
        fs.mkdirSync(dlesDir, { recursive: true });
      }

      const filename = `${dleData.name}_${dleData.symbol}_${Date.now()}.json`;
      const filepath = path.join(dlesDir, filename);
      
      fs.writeFileSync(filepath, JSON.stringify(dleData, null, 2));
      logger.info(`✅ Данные DLE сохранены: ${filepath}`);
    } catch (error) {
      logger.error('Ошибка при сохранении данных DLE:', error);
      throw error;
    }
  }

  /**
   * Подготавливает параметры для деплоя
   * @param {Object} params - Исходные параметры
   * @returns {Object} - Подготовленные параметры
   */
  prepareDeployParams(params) {
    return {
      name: params.name,
      symbol: params.symbol,
      location: params.location,
      coordinates: params.coordinates,
      jurisdiction: params.jurisdiction,
      okvedCodes: params.okvedCodes || [],
      kpp: params.kpp,
      quorumPercentage: params.quorumPercentage,
      initialPartners: params.initialPartners,
      initialAmounts: params.initialAmounts,
      supportedChainIds: params.supportedChainIds,
      currentChainId: params.currentChainId || params.supportedChainIds[0],
      logoURI: params.logoURI,
      privateKey: params.privateKey,
      etherscanApiKey: params.etherscanApiKey,
      autoVerifyAfterDeploy: params.autoVerifyAfterDeploy !== undefined ? params.autoVerifyAfterDeploy : true
    };
  }

  /**
   * Запускает мультисетевой деплой через скрипт
   * @param {string} deploymentId - Идентификатор деплоя
   * @param {Object} opts - Дополнительные опции
   * @returns {Promise<Object>} - Результат выполнения скрипта
   */
  async runDeployMultichain(deploymentId, opts = {}) {
    return new Promise((resolve, reject) => {
      const scriptPath = path.join(__dirname, '../scripts/deploy/deploy-multichain.js');
      const args = [];
      
      console.log(`🚀 Запускаем скрипт деплоя: ${scriptPath}`);
      logger.info(`🚀 Запускаем скрипт деплоя: ${scriptPath}`);
      
      const child = spawn('npx', ['hardhat', 'run', scriptPath], {
        cwd: path.join(__dirname, '..'),
        env: {
          ...process.env,
          DEPLOYMENT_ID: deploymentId, // Передаем deploymentId в скрипт
          ...opts.env
        },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        const output = data.toString();
        stdout += output;
        console.log(output);
        
        // НЕ отправляем логи через WebSocket здесь - они уже отправляются в скрипте деплоя
        // Это предотвращает дублирование логов
      });

      child.stderr.on('data', (data) => {
        const output = data.toString();
        stderr += output;
        console.error(output);
        
        // НЕ отправляем ошибки через WebSocket здесь - они уже отправляются в скрипте деплоя
        // Это предотвращает дублирование логов
      });

      child.on('close', (code) => {
          if (code === 0) {
          resolve({ stdout, stderr, code });
          } else {
          reject(new Error(`Скрипт деплоя завершился с кодом ${code}: ${stderr}`));
        }
      });

      child.on('error', (error) => {
        reject(new Error(`Ошибка при запуске скрипта деплоя: ${error.message}`));
      });
    });
  }

  /**
   * Извлекает результат деплоя из вывода скрипта
   * @param {string} stdout - Вывод скрипта
   * @returns {Object|null} - Результат деплоя
   */
  extractDeployResult(stdout, deployParams = null) {
    logger.info(`🔍 Анализируем вывод деплоя (${stdout.length} символов)`);
    
    // Ищем MULTICHAIN_DEPLOY_RESULT в выводе
    const resultMatch = stdout.match(/MULTICHAIN_DEPLOY_RESULT\s+(.+)/);
    
    if (resultMatch) {
      try {
        const deployResults = JSON.parse(resultMatch[1]);
        logger.info(`📊 Результаты деплоя: ${JSON.stringify(deployResults, null, 2)}`);
        // Проверяем, что есть успешные деплои
        const successfulDeploys = deployResults.filter(r => r.address && r.address !== '0x0000000000000000000000000000000000000000');
        logger.info(`✅ Успешные деплои: ${successfulDeploys.length}, адреса: ${successfulDeploys.map(d => d.address).join(', ')}`);
        
        if (successfulDeploys.length > 0) {
          return {
            success: true,
            data: {
              deployedNetworks: deployResults,
              dleAddress: successfulDeploys[0].address, // Используем первый успешный адрес
              totalNetworks: deployResults.length,
              successfulNetworks: successfulDeploys.length,
              // Добавляем данные из параметров деплоя
              name: deployParams?.name || 'Unknown',
              symbol: deployParams?.symbol || 'UNK',
              location: deployParams?.location || 'Не указан',
              coordinates: deployParams?.coordinates || '0,0',
              jurisdiction: deployParams?.jurisdiction || 0,
              quorumPercentage: deployParams?.quorumPercentage || 51,
              logoURI: deployParams?.logoURI || '/uploads/logos/default-token.svg'
            }
          };
        }
      } catch (e) {
        logger.error('Ошибка парсинга JSON результата:', e);
      }
    } else {
      // Если MULTICHAIN_DEPLOY_RESULT не найден, ищем другие индикаторы успеха
      logger.warn('⚠️ MULTICHAIN_DEPLOY_RESULT не найден в выводе');
      
      // Ищем индикаторы успешного деплоя
      const successIndicators = [
        'DLE deployment completed successfully',
        'SUCCESS: All DLE addresses are identical',
        'deployed at=',
        'deployment SUCCESS'
      ];
      
      const hasSuccessIndicator = successIndicators.some(indicator => 
        stdout.includes(indicator)
      );
      
      if (hasSuccessIndicator) {
        logger.info('✅ Найден индикатор успешного деплоя');
        
        // Ищем адреса контрактов в выводе
        const addressMatch = stdout.match(/deployed at=([0-9a-fA-Fx]+)/);
        if (addressMatch) {
          const contractAddress = addressMatch[1];
          logger.info(`✅ Найден адрес контракта: ${contractAddress}`);
          
          return {
            success: true,
            data: {
              dleAddress: contractAddress,
              totalNetworks: 1,
              successfulNetworks: 1,
              // Добавляем данные из параметров деплоя
              name: deployParams?.name || 'Unknown',
              symbol: deployParams?.symbol || 'UNK',
              location: deployParams?.location || 'Не указан',
              coordinates: deployParams?.coordinates || '0,0',
              jurisdiction: deployParams?.jurisdiction || 0,
              quorumPercentage: deployParams?.quorumPercentage || 51,
              logoURI: deployParams?.logoURI || '/uploads/logos/default-token.svg'
            }
          };
        }
      }
      
      // Логируем последние строки вывода для отладки
      const lines = stdout.split('\n');
      const lastLines = lines.slice(-10).join('\n');
      logger.info(`📋 Последние строки вывода:\n${lastLines}`);
    }

    return null;
  }

  /**
   * Получает параметры деплоя из базы данных
   * @param {string} deploymentId - Идентификатор деплоя
   * @returns {Promise<Object|null>} - Параметры деплоя или null
   */
  async getDeployParams(deploymentId) {
    try {
      logger.info(`📖 Получение параметров деплоя из БД: ${deploymentId}`);
      return await this.deployParamsService.getDeployParams(deploymentId);
    } catch (error) {
      logger.error(`❌ Ошибка при получении параметров деплоя: ${error.message}`);
      throw error;
    }
  }

  /**
   * Получает последние параметры деплоя
   * @param {number} limit - Количество записей
   * @returns {Promise<Array>} - Список параметров деплоя
   */
  async getLatestDeployParams(limit = 10) {
    try {
      logger.info(`📋 Получение последних параметров деплоя (лимит: ${limit})`);
      return await this.deployParamsService.getLatestDeployParams(limit);
    } catch (error) {
      logger.error(`❌ Ошибка при получении последних параметров деплоя: ${error.message}`);
      throw error;
    }
  }

  /**
   * Получает список всех созданных DLE v2
   * @returns {Array<Object>} - Список DLE v2
   */
  getAllDLEs() {
    try {
      const dlesDir = path.join(__dirname, '../contracts-data/dles');
      
      if (!fs.existsSync(dlesDir)) {
        return [];
      }
      
      const files = fs.readdirSync(dlesDir);
      const dles = [];

      for (const file of files) {
        if (file.endsWith('.json')) {
          try {
            const filepath = path.join(dlesDir, file);
            const content = fs.readFileSync(filepath, 'utf8');
            const dleData = JSON.parse(content);
            dles.push(dleData);
          } catch (error) {
            logger.warn(`Ошибка при чтении файла ${file}:`, error.message);
          }
        }
      }

      return dles.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    } catch (error) {
      logger.error('Ошибка при получении списка DLE:', error);
      return [];
    }
  }

  /**
   * Группирует DLE по мультисетевым деплоям
   * @param {Array} allDles - Все DLE
   * @returns {Array} - Сгруппированные DLE
   */
  async groupMultichainDLEs(allDles) {
    const groups = new Map();
    
    for (const dle of allDles) {
      const groupKey = this.createGroupKey(dle);
      
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          name: dle.name,
          symbol: dle.symbol,
          location: dle.location,
          jurisdiction: dle.jurisdiction,
          createdAt: dle.createdAt,
          deploymentId: dle.deploymentId,
          networks: [],
          totalSupply: dle.totalSupply,
          partnerCount: dle.partnerBalances?.length || 0
        });
      }

      groups.get(groupKey).networks.push({
          chainId: dle.chainId,
        address: dle.address,
        networkName: (await this.getRpcUrlForChain(dle.chainId))?.name || `Chain ${dle.chainId}`,
        status: dle.status || 'active'
      });
    }

    return Array.from(groups.values());
  }

  /**
   * Создает ключ для группировки DLE
   * @param {Object} dle - Данные DLE
   * @returns {string} - Ключ группировки
   */
  createGroupKey(dle) {
    return `${dle.name}_${dle.symbol}_${dle.jurisdiction}_${dle.location}`;
  }

  /**
   * Получает RPC URL для сети
   * @param {number} chainId - ID сети
   * @returns {Object|null} - Информация о RPC
   */
  async getRpcUrlForChain(chainId) {
    try {
      // Получаем RPC URL из базы данных
      const rpcService = require('./rpcProviderService');
      const rpcUrl = await rpcService.getRpcUrlByChainId(chainId);
      
      if (!rpcUrl) {
        return null;
      }
      
      // Возвращаем объект с RPC URL из базы данных
      return { 
        name: `Chain ${chainId}`, 
        url: rpcUrl 
      };
    } catch (error) {
      console.error(`[DLE V2 Service] Ошибка получения RPC для chain_id ${chainId}:`, error);
      return null;
    }
  }

  /**
   * Проверяет баланс для деплоя в указанных сетях
   * @param {Array<number>} chainIds - Список ID сетей
   * @param {string} privateKey - Приватный ключ
   * @returns {Promise<void>}
   */
  async checkBalances(chainIds, privateKey) {
    const wallet = new ethers.Wallet(privateKey);
    const minBalance = ethers.parseEther('0.01'); // Минимум 0.01 ETH

    for (const chainId of chainIds) {
      try {
        const rpcUrl = await getRpcUrlByChainId(chainId);
        if (!rpcUrl) {
          throw new Error(`RPC URL не найден для сети ${chainId}`);
        }

        const provider = new ethers.JsonRpcProvider(await getRpcUrlByChainId(chainId));
        const balance = await provider.getBalance(wallet.address);
        
        console.log(`💰 Баланс в сети ${chainId}: ${ethers.formatEther(balance)} ETH`);
        
        if (balance < minBalance) {
          throw new Error(`Недостаточный баланс в сети ${chainId}: ${ethers.formatEther(balance)} ETH (минимум: ${ethers.formatEther(minBalance)} ETH)`);
        }
      } catch (error) {
        logger.error(`Ошибка при проверке баланса в сети ${chainId}:`, error.message);
        throw error;
      }
    }
  }
}

module.exports = DLEV2Service;