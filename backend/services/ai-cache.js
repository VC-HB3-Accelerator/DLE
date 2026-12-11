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

/**
 * Кэширование AI ответов для ускорения работы
 * Использует настройки из aiConfigService
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const ollamaConfig = require('./ollamaConfig');
const aiConfigService = require('./aiConfigService');

class AICache {
  constructor() {
    this.cache = new Map();
    this.maxSize = 1000;
    this.ttl = 86400000;
    this.ragTtl = 300000;
    this.enabled = true;
    this.inflight = new Map();
    this.generation = 0;
    if (!require('../db').isMochaProcess()) {
      this._loadSettings();
    }
    if (typeof aiConfigService.onChange === 'function') {
      aiConfigService.onChange(() => { this._loadSettings().catch(() => {}); });
    }
  }

  /**
   * Загружает настройки кэша из aiConfigService
   * @private
   */
  async _loadSettings() {
    try {
      const cacheConfig = await aiConfigService.getCacheConfig();
      this.maxSize = cacheConfig.maxSize || 1000;
      this.ttl = cacheConfig.llmTTL || 86400000;
      this.ragTtl = cacheConfig.ragTTL || 300000;
      this.enabled = cacheConfig.enabled !== false;
    } catch (error) {
      logger.warn('[AICache] Ошибка загрузки настроек, используем дефолты:', error.message);
      const timeouts = ollamaConfig.getTimeouts();
      this.maxSize = timeouts.cacheMax || 1000;
      this.ttl = timeouts.cacheLLM || 86400000;
      this.ragTtl = timeouts.cacheRAG || 300000;
      this.enabled = true;
    }
  }

  isEnabled() {
    const envOk = process.env.USE_AI_CACHE !== 'false';
    return envOk && this.enabled !== false;
  }

  async reloadFromConfig() {
    await this._loadSettings();
  }

  /**
   * Получает актуальные настройки (перезагружает из БД)
   */
  async _getSettings() {
    await this._loadSettings();
    return {
      maxSize: this.maxSize,
      ttl: this.ttl,
      ragTtl: this.ragTtl
    };
  }

  /**
   * Генерация ключа кэша на основе запроса.
   * Учитывает model / format / tools — иначе ложные HIT между чатом и structured-задачами.
   */
  async generateKey(messages, options = {}) {
    const llmParams = await aiConfigService.getLLMParameters();

    const toolNames = Array.isArray(options.tools)
      ? options.tools
        .map((t) => t?.function?.name || t?.name || null)
        .filter(Boolean)
        .sort()
      : null;

    const content = JSON.stringify({
      messages: (messages || []).map((m) => ({ role: m.role, content: m.content })),
      model: options.model || null,
      temperature: options.temperature ?? llmParams.temperature,
      maxTokens: options.maxTokens ?? options.num_predict ?? llmParams.maxTokens,
      format: options.format !== undefined ? options.format : null,
      tool_choice: options.tool_choice || null,
      tools: toolNames
    });
    return crypto.createHash('md5').update(content).digest('hex');
  }

  /**
   * Генерация ключа для RAG результатов
   * Включает tagIds для учета фильтрации по тегам
   */
  generateKeyForRAG(tableId, userQuestion, product = null, userId = null, tagIds = null) {
    // Сортируем tagIds для стабильности ключа (одинаковый порядок = одинаковый ключ)
    const sortedTagIds = tagIds ? [...tagIds].sort((a, b) => a - b) : null;
    const content = JSON.stringify({ tableId, userQuestion, product, userId, tagIds: sortedTagIds });
    return crypto.createHash('md5').update(content).digest('hex');
  }

  /**
   * Получение ответа из кэша (LLM)
   */
  get(key) {
    if (!this.isEnabled()) return null;
    const cached = this.cache.get(key);
    if (!cached) return null;

    if (Date.now() - cached.timestamp > this.ttl) {
      this.cache.delete(key);
      return null;
    }

    logger.info(`[AICache] Cache hit for key: ${key.substring(0, 8)}...`);
    return cached.response;
  }

  /**
   * Получение с учетом типа кэша (RAG или LLM)
   */
  getWithTTL(key, type = 'llm') {
    if (!this.isEnabled()) return null;
    const cached = this.cache.get(key);
    if (!cached) return null;

    const ttl = type === 'rag' ? this.ragTtl : this.ttl;

    if (Date.now() - cached.timestamp > ttl) {
      this.cache.delete(key);
      return null;
    }

    logger.info(`[AICache] Cache hit (${type}) for key: ${key.substring(0, 8)}...`);
    return cached.response;
  }

  /**
   * Сохранение в кэш
   */
  set(key, value, type = 'llm') {
    if (!this.isEnabled()) return;
    if (this.cache.size >= this.maxSize) {
      // Удаляем самую старую запись
      const oldestKey = Array.from(this.cache.keys())[0];
      this.cache.delete(oldestKey);
      logger.warn(`[AICache] Кэш переполнен, удалена старая запись: ${oldestKey.substring(0, 8)}...`);
    }

    this.cache.set(key, {
      response: value,
      timestamp: Date.now(),
      type
    });

    logger.debug(`[AICache] Сохранено в кэш (${type}): ${key.substring(0, 8)}...`);
  }

  /**
   * Сохранение с указанием типа
   */
  setWithType(key, value, type = 'llm') {
    this.set(key, value, type);
  }

  /**
   * Один расчёт на ключ для параллельных cache miss.
   * Возвращает метаданные, чтобы вызывающий код сохранял прежнюю семантику cache hit.
   */
  async getOrCompute(key, compute, type = 'llm', options = {}) {
    const cached = this.getWithTTL(key, type);
    if (cached !== null && cached !== undefined) {
      return { value: cached, cacheHit: true };
    }
    if (this.inflight.has(key)) {
      const shared = await this.inflight.get(key);
      const cachedAfterCompute = this.getWithTTL(key, type);
      return cachedAfterCompute !== null && cachedAfterCompute !== undefined
        ? { value: cachedAfterCompute, cacheHit: true }
        : shared;
    }

    const generation = this.generation;
    const pending = Promise.resolve()
      .then(compute)
      .then((value) => {
        const cacheValue = typeof options.cacheValue === 'function'
          ? options.cacheValue(value)
          : value;
        const shouldCache = typeof options.shouldCache === 'function'
          ? options.shouldCache(cacheValue, value)
          : true;
        if (generation === this.generation && shouldCache) {
          this.set(key, cacheValue, type);
        }
        return { value, cacheHit: false };
      })
      .finally(() => {
        if (this.inflight.get(key) === pending) this.inflight.delete(key);
      });
    this.inflight.set(key, pending);
    return pending;
  }

  /**
   * Очистка кэша
   */
  clear() {
    const size = this.cache.size;
    this.generation += 1;
    this.cache.clear();
    this.inflight.clear();
    logger.info(`[AICache] Кэш очищен. Удалено записей: ${size}`);
    return size;
  }

  /**
   * Получение статистики
   */
  getStats() {
    const stats = {
      size: this.cache.size,
      maxSize: this.maxSize,
      ttl: this.ttl,
      ragTtl: this.ragTtl
    };

    // Подсчитываем по типам
    let llmCount = 0;
    let ragCount = 0;
    for (const [key, value] of this.cache.entries()) {
      if (value.type === 'rag') {
        ragCount++;
      } else {
        llmCount++;
      }
    }

    stats.llmCount = llmCount;
    stats.ragCount = ragCount;

    return stats;
  }

  /**
   * Получение статистики по типам
   */
  getStatsByType() {
    const stats = {
      llm: { count: 0, size: 0 },
      rag: { count: 0, size: 0 }
    };

    for (const [key, value] of this.cache.entries()) {
      const type = value.type || 'llm';
      stats[type].count++;
      stats[type].size += JSON.stringify(value.response).length;
    }

    return stats;
  }

  /**
   * Инвалидация кэша по префиксу
   */
  invalidateByPrefix(prefix) {
    let count = 0;
    let invalidatedInflight = false;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
        count++;
      }
    }
    for (const key of this.inflight.keys()) {
      if (key.startsWith(prefix)) {
        this.inflight.delete(key);
        invalidatedInflight = true;
      }
    }
    if (count > 0 || invalidatedInflight) this.generation += 1;
    if (count > 0) {
      logger.info(`[AICache] Инвалидировано записей с префиксом ${prefix}: ${count}`);
    }
    return count;
  }
}

// Экспортируем singleton экземпляр
const aiCache = new AICache();

module.exports = aiCache;

