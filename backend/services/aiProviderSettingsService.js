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
const OpenAI = require('openai');
const axios = require('axios');
const ollamaConfig = require('./ollamaConfig');
const openaiProxy = require('./openaiProxy');
const blancVpnService = require('./blancVpnService');

const TABLE = 'ai_providers_settings';
const TIMEOUTS = ollamaConfig.getTimeouts();
const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com';
const QWENCLOUD_DEFAULT_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
const GROK_DEFAULT_BASE_URL = 'https://api.x.ai/v1';

/** DashScope / Model Studio часто не отдаёт полный /models — запасной список для UI. */
const QWENCLOUD_FALLBACK_MODELS = [
  'qwen-plus',
  'qwen-turbo',
  'qwen-max',
  'qwen-flash',
  'qwen3.5-plus',
  'qwen3-max',
  'qwen3.7-plus',
  'qwen3.8-max',
  'qwen-omni-turbo',
  'qwen3.5-omni-flash',
  'qwen3.5-omni-plus',
  'qwen3.5-omni-flash-realtime',
  'qwen3.5-omni-plus-realtime',
  'qwen3-asr-flash',
  'qwen-audio-3.0-tts-plus'
];

function resolveDeepseekBaseUrl(base_url) {
  const trimmed = String(base_url || '').trim();
  return trimmed || DEEPSEEK_DEFAULT_BASE_URL;
}

function resolveQwenCloudBaseUrl(base_url) {
  const trimmed = String(base_url || '').trim();
  return trimmed || QWENCLOUD_DEFAULT_BASE_URL;
}

function resolveGrokBaseUrl(base_url) {
  const trimmed = String(base_url || '').trim().replace(/\/+$/, '');
  return trimmed || GROK_DEFAULT_BASE_URL;
}

function mapOpenAiModelsList(res) {
  return res?.data ? res.data.map((m) => ({ id: m.id, ...m })) : [];
}

function qwenCloudFallbackModels() {
  return QWENCLOUD_FALLBACK_MODELS.map((id) => ({ id }));
}

const MAX_FREE_MODELS = 20;
const MODEL_ID_RE = /^[\w.:/-]{1,80}$/;

/** Строка или массив id → массив без пустых, дублей и мусора, по порядку. */
function parseModelList(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  const out = [];
  for (const item of raw) {
    const id = String(item || '').trim();
    if (!id || !MODEL_ID_RE.test(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= MAX_FREE_MODELS) break;
  }
  return out;
}

/** DeepSeek — OpenAI-compatible API, без openai proxy/Blanc. */
async function createDeepseekClient(settings) {
  if (!settings?.api_key) {
    const err = new Error('DeepSeek API key не настроен');
    err.status = 400;
    err.expose = true;
    err.code = 'DEEPSEEK_KEY_MISSING';
    throw err;
  }
  const opts = {
    apiKey: settings.api_key,
    baseURL: resolveDeepseekBaseUrl(settings.base_url)
  };
  await openaiProxy.applyActiveProxy(opts);
  return new OpenAI(opts);
}

/** Qwen Cloud / DashScope — OpenAI-compatible API, без openai proxy/Blanc. */
async function createQwenCloudClient(settings) {
  if (!settings?.api_key) {
    const err = new Error('Qwen Cloud API key не настроен');
    err.status = 400;
    err.expose = true;
    err.code = 'QWENCLOUD_KEY_MISSING';
    throw err;
  }
  const opts = {
    apiKey: settings.api_key,
    baseURL: resolveQwenCloudBaseUrl(settings.base_url)
  };
  await openaiProxy.applyActiveProxy(opts);
  return new OpenAI(opts);
}

/** xAI Grok — OpenAI-compatible API, без openai proxy/Blanc. */
async function createGrokClient(settings) {
  if (!settings?.api_key) {
    const err = new Error('Grok API key не настроен');
    err.status = 400;
    err.expose = true;
    err.code = 'GROK_KEY_MISSING';
    throw err;
  }
  const opts = {
    apiKey: settings.api_key,
    baseURL: resolveGrokBaseUrl(settings.base_url)
  };
  await openaiProxy.applyActiveProxy(opts);
  return new OpenAI(opts);
}

async function createOpenAiCompatibleProviderClient(provider, settings) {
  if (provider === 'deepseek') return createDeepseekClient(settings);
  if (provider === 'qwencloud') return createQwenCloudClient(settings);
  if (provider === 'grok') return createGrokClient(settings);
  throw new Error(`Неизвестный OpenAI-compatible провайдер: ${provider}`);
}

async function inspectGrokApiKey(settings = {}) {
  const apiKey = String(settings.api_key || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'Grok API key не настроен' };
  }
  const base = resolveGrokBaseUrl(settings.base_url);
  try {
    const res = await openaiProxy.externalFetch(`${base}/api-key`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (res.status === 401) {
      return { ok: false, error: 'Ключ Grok отклонён' };
    }
    if (res.status !== 200) {
      const msg = (typeof data.error === 'string' && data.error)
        || (typeof data.message === 'string' && data.message)
        || (/not available in your region/i.test(text)
          ? 'xAI недоступен из региона сервера'
          : `Grok /api-key HTTP ${res.status}`);
      return { ok: false, error: String(msg) };
    }
    if (data.api_key_blocked) {
      return { ok: false, error: 'Ключ Grok заблокирован' };
    }
    if (data.api_key_disabled) {
      return { ok: false, error: 'Ключ Grok отключён' };
    }
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function getProviderSettings(provider) {
  const settings = await encryptedDb.getData(TABLE, { provider: provider }, 1);
  return settings[0] || null;
}

async function upsertProviderSettings({
  provider,
  api_key,
  base_url,
  selected_model,
  embedding_model,
  proxy_url,
  proxy_enabled,
  blanc_subscription_url,
  proxy_openai,
  proxy_telegram,
  free_models
}) {
  const data = {
    provider: provider,
    api_key: api_key,
    base_url: base_url,
    selected_model: selected_model,
    embedding_model: embedding_model,
    updated_at: new Date()
  };

  const freeModelsList = provider === 'qwencloud' && free_models !== undefined
    ? parseModelList(free_models)
    : null;
  if (freeModelsList?.length) data.free_models = freeModelsList.join(', ');

  if (provider === 'openai') {
    if (proxy_url !== undefined) {
      data.proxy_url = proxy_url ? openaiProxy.normalizeProxyUrl(proxy_url) : '';
      if (data.proxy_url && !blancVpnService.isBlancSubscriptionUrl(data.proxy_url)) {
        openaiProxy.assertManualProxyUrl(data.proxy_url);
      }
    }
    if (proxy_enabled !== undefined) {
      data.proxy_enabled = Boolean(proxy_enabled);
    }
    if (blanc_subscription_url !== undefined) {
      const sub = String(blanc_subscription_url || '').trim();
      if (sub) {
        blancVpnService.assertBlancSubscriptionUrl(sub);
        data.blanc_subscription_url = sub;
      } else {
        data.blanc_subscription_url = '';
      }
    }
    if (proxy_openai !== undefined) {
      data.proxy_openai = Boolean(proxy_openai);
    }
    if (proxy_telegram !== undefined) {
      data.proxy_telegram = Boolean(proxy_telegram);
    }
  }

  // Проверяем, существует ли запись
  const existing = await encryptedDb.getData(TABLE, { provider: provider }, 1);

  let saved;
  if (existing.length > 0) {
    saved = await encryptedDb.saveData(TABLE, data, { id: existing[0].id });
  } else {
    saved = await encryptedDb.saveData(TABLE, data);
  }

  // saveData пропускает пустые значения — очистку списка делаем явно.
  if (freeModelsList && !freeModelsList.length) {
    const rowId = existing[0]?.id || saved?.id;
    if (rowId) {
      await require('../db').getQuery()(`UPDATE ${TABLE} SET free_models = NULL WHERE id = $1`, [rowId]);
      saved = null;
    }
  }

  // После сохранения — обновить Xray config из Blanc subscription
  if (provider === 'openai') {
    const merged = {
      ...(existing[0] || {}),
      ...data,
      proxy_enabled: data.proxy_enabled !== undefined
        ? data.proxy_enabled
        : Boolean(existing[0]?.proxy_enabled),
      blanc_subscription_url: data.blanc_subscription_url !== undefined
        ? data.blanc_subscription_url
        : (existing[0]?.blanc_subscription_url || '')
    };
    openaiProxy.invalidateProxyCache();
    if (merged.proxy_enabled && merged.blanc_subscription_url) {
      try {
        await blancVpnService.applySubscription(merged.blanc_subscription_url);
      } catch (e) {
        const err = new Error(`BlancVPN: ${e.message}`);
        err.expose = e.expose === true;
        err.status = err.expose ? e.status : 502;
        throw err;
      }
    }
  }

  return saved || (await getProviderSettings(provider));
}

async function deleteProviderSettings(provider) {
  await encryptedDb.deleteData(TABLE, { provider: provider });
}

async function getProviderModels(provider, settings = {}, options = {}) {
  const liveOnly = Boolean(options.liveOnly);
  try {
    if (provider === 'openai') {
      const client = await openaiProxy.createOpenAIClient({
        api_key: settings.api_key,
        base_url: settings.base_url,
        proxy_url: settings.proxy_url,
        proxy_enabled: settings.proxy_enabled,
        blanc_subscription_url: settings.blanc_subscription_url,
        proxy_openai: settings.proxy_openai,
        proxy_telegram: settings.proxy_telegram
      });
      const res = await client.models.list();
      return res.data ? res.data.map(m => ({ id: m.id, ...m })) : [];
    }
    if (provider === 'deepseek') {
      const client = await createDeepseekClient(settings);
      const res = await client.models.list();
      return mapOpenAiModelsList(res);
    }
    if (provider === 'grok') {
      const client = await createGrokClient(settings);
      let listed = [];
      try {
        const res = await client.models.list();
        listed = mapOpenAiModelsList(res);
      } catch (listErr) {
        if (liveOnly && options.throwOnError) throw listErr;
        const logger = require('../utils/logger');
        logger.warn(`[aiProviderSettings] grok models.list: ${listErr.message}`);
      }
      const selected = String(settings.selected_model || '').trim();
      if (selected && !listed.some((m) => String(m.id) === selected)) {
        listed.unshift({ id: selected });
      }
      return listed;
    }
    if (provider === 'qwencloud') {
      const registry = require('./orchProviderRegistry');
      if (registry.qwenKeyType(settings.base_url) === 'qwen_token') {
        try {
          const planModels = await registry.fetchTokenPlanCatalog();
          if (planModels.length) {
            const selected = String(settings.selected_model || '').trim();
            const merged = [...planModels];
            if (!liveOnly && selected && !merged.some((m) => String(m.id) === selected)) {
              merged.unshift({ id: selected });
            }
            return merged;
          }
        } catch (planErr) {
          if (liveOnly && options.throwOnError) throw planErr;
          const logger = require('../utils/logger');
          logger.warn(`[aiProviderSettings] qwencloud token plan catalog: ${planErr.message}`);
        }
      }
      const client = await createQwenCloudClient(settings);
      let listed = [];
      try {
        const res = await client.models.list();
        listed = mapOpenAiModelsList(res);
      } catch (listErr) {
        if (liveOnly && options.throwOnError) throw listErr;
        const logger = require('../utils/logger');
        logger.warn(`[aiProviderSettings] qwencloud models.list fallback: ${listErr.message}`);
      }
      const selected = String(settings.selected_model || '').trim();
      // Каталог ключа. Зашитый список — только если /models ничего не вернул.
      const merged = listed.length ? [...listed] : qwenCloudFallbackModels();
      if (selected && !merged.some((m) => String(m.id) === selected)) {
        merged.unshift({ id: selected });
      }
      if (liveOnly) return listed.length ? [...listed] : [];
      return merged;
    }
    if (provider === 'anthropic') {
      const client = await openaiProxy.createAnthropicClient({ apiKey: settings.api_key, baseURL: settings.base_url });
      const res = await client.models.list();
      return res.data ? res.data.map(m => ({ id: m.id, ...m })) : [];
    }
    if (provider === 'google') {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = openaiProxy.wrapGoogleClient(new GoogleGenAI({ apiKey: settings.api_key, baseUrl: settings.base_url }));
      const pager = await ai.models.list();
      const models = [];
      for await (const model of pager) {
        models.push(model);
      }
      return models;
    }
    if (provider === 'ollama') {
      const baseUrl = settings.base_url || ollamaConfig.getBaseUrl();
      const response = await axios.get(`${baseUrl}/api/tags`, {
        timeout: TIMEOUTS.ollamaTags || 15000
      });
      return (response.data?.models || []).map((m) => ({
        id: m.name,
        name: m.name
      }));
    }
    return [];
  } catch (error) {
    if (options.throwOnError) throw error;
    const logger = require('../utils/logger');
    logger.warn(`[aiProviderSettings] getProviderModels(${provider}):`, error.message);
    return [];
  }
}

async function discoverProviderCapabilities(provider, settings = {}) {
  if (provider !== 'qwencloud') {
    return {
      connection: null,
      plan: { status: 'blocked', reason: 'provider_discovery_not_registered' },
      models: [],
      persisted: false,
    };
  }
  const registry = require('./orchProviderRegistry');
  return registry.discoverQwenConnection(settings, {
    listModels: () => getProviderModels(provider, settings, {
      liveOnly: true,
      throwOnError: true,
    }),
  });
}

async function verifyProviderKey(provider, settings = {}) {
  try {
    if (provider === 'openai') {
      // VPN-страница: достаточно применить Blanc без ключа OpenAI
      if (
        !settings.api_key
        && settings.proxy_enabled
        && String(settings.blanc_subscription_url || '').trim()
      ) {
        return { success: true };
      }
      const client = await openaiProxy.createOpenAIClient({
        api_key: settings.api_key,
        base_url: settings.base_url,
        proxy_url: settings.proxy_url,
        proxy_enabled: settings.proxy_enabled,
        blanc_subscription_url: settings.blanc_subscription_url,
        proxy_openai: settings.proxy_openai !== undefined ? settings.proxy_openai : true,
        proxy_telegram: settings.proxy_telegram
      });
      await client.models.list();
      return { success: true };
    }
    if (provider === 'deepseek') {
      const client = await createDeepseekClient(settings);
      await client.models.list();
      return { success: true };
    }
    if (provider === 'qwencloud') {
      const client = await createQwenCloudClient(settings);
      try {
        await client.models.list();
        return { success: true };
      } catch (listErr) {
        // /models у DashScope часто недоступен — проверяем ключ мини-chat
        const model = String(settings.selected_model || QWENCLOUD_FALLBACK_MODELS[0]).trim();
        await client.chat.completions.create({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1
        });
        return { success: true };
      }
    }
    if (provider === 'grok') {
      const inspected = await inspectGrokApiKey(settings);
      if (!inspected.ok) {
        return { success: false, error: inspected.error };
      }
      return { success: true };
    }
    if (provider === 'anthropic') {
      const client = await openaiProxy.createAnthropicClient({ apiKey: settings.api_key, baseURL: settings.base_url });
      await client.models.list();
      return { success: true };
    }
    if (provider === 'google') {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = openaiProxy.wrapGoogleClient(new GoogleGenAI({ apiKey: settings.api_key, baseUrl: settings.base_url }));
      const pager = await ai.models.list();
      for await (const _ of pager) {
        break;
      }
      return { success: true };
    }
    if (provider === 'ollama') {
      // Для Ollama — всегда true (локальный)
      return { success: true };
    }
    return { success: false, error: 'Unknown provider' };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function getAllLLMModels() {
  try {
    // Получаем все настройки провайдеров
    const providers = await encryptedDb.getData(TABLE, {});
    
    // Собираем все модели из всех провайдеров
    const allModels = [];
    
    for (const provider of providers) {
      if (provider.provider === 'qwencloud_interpretation') continue;
      if (provider.selected_model) {
        // Фильтруем embedding модели - они не должны быть в списке LLM
        const modelName = provider.selected_model.toLowerCase();
        const isEmbeddingModel = modelName.includes('embed') || 
                                modelName.includes('embedding') || 
                                modelName.includes('bge') || 
                                modelName.includes('nomic') ||
                                modelName.includes('text-embedding') ||
                                modelName.includes('mxbai') ||
                                modelName.includes('sentence') ||
                                modelName.includes('ada-002') ||
                                modelName.includes('text-embedding-ada') ||
                                modelName.includes('text-embedding-3');
        
        if (!isEmbeddingModel) {
          allModels.push({ 
            id: provider.selected_model, 
            provider: provider.provider 
          });
        }
      }
    }
    
    // Для Ollama проверяем реально установленные модели через HTTP API
    try {
      const ollamaUrl = ollamaConfig.getBaseUrl();
      
      const response = await axios.get(`${ollamaUrl}/api/tags`, { 
        timeout: TIMEOUTS.ollamaTags 
      });
      
      const models = response.data.models || [];
      for (const model of models) {
        // Фильтруем embedding модели из Ollama
        const modelName = model.name.toLowerCase();
        const isEmbeddingModel = modelName.includes('embed') || 
                                modelName.includes('embedding') || 
                                modelName.includes('bge') || 
                                modelName.includes('nomic') ||
                                modelName.includes('mxbai') ||
                                modelName.includes('sentence');
        
        if (!isEmbeddingModel) {
          allModels.push({ 
            id: model.name, 
            provider: 'ollama' 
          });
        }
      }
    } catch (ollamaError) {
      // console.error('Error checking Ollama models:', ollamaError);
      // Если не удалось проверить Ollama, добавляем базовые модели
      allModels.push({ id: 'qwen2.5:7b', provider: 'ollama' });
    }

    // DeepSeek: список моделей из API (OpenAI-compatible)
    try {
      const deepseekSettings = await getProviderSettings('deepseek');
      if (deepseekSettings?.api_key) {
        const deepseekModels = await getProviderModels('deepseek', deepseekSettings);
        for (const model of deepseekModels) {
          const id = model.id || model.name;
          if (!id) continue;
          allModels.push({ id: String(id), provider: 'deepseek' });
        }
      }
    } catch (deepseekError) {
      const logger = require('../utils/logger');
      logger.warn('[aiProviderSettings] getAllLLMModels deepseek:', deepseekError.message);
    }

    // Qwen Cloud / DashScope: список моделей из API (OpenAI-compatible)
    try {
      const qwenSettings = await getProviderSettings('qwencloud');
      if (qwenSettings?.api_key) {
        const qwenModels = await getProviderModels('qwencloud', qwenSettings);
        for (const model of qwenModels) {
          const id = model.id || model.name;
          if (!id) continue;
          allModels.push({ id: String(id), provider: 'qwencloud' });
        }
      }
    } catch (qwenError) {
      const logger = require('../utils/logger');
      logger.warn('[aiProviderSettings] getAllLLMModels qwencloud:', qwenError.message);
    }

    // xAI Grok: список моделей из API (OpenAI-compatible)
    try {
      const grokSettings = await getProviderSettings('grok');
      if (grokSettings?.api_key) {
        const grokModels = await getProviderModels('grok', grokSettings);
        for (const model of grokModels) {
          const id = model.id || model.name;
          if (!id) continue;
          allModels.push({ id: String(id), provider: 'grok' });
        }
      }
    } catch (grokError) {
      const logger = require('../utils/logger');
      logger.warn('[aiProviderSettings] getAllLLMModels grok:', grokError.message);
    }
    
    // Убираем дубликаты
    const uniqueModels = [];
    const seen = new Set();
    
    for (const model of allModels) {
      const key = `${model.id}-${model.provider}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueModels.push(model);
      }
    }
    
    return uniqueModels;
  } catch (error) {
    // console.error('Error getting LLM models:', error);
    return [];
  }
}

async function getAllEmbeddingModels() {
  try {
    const { listCatalog } = require('./embeddingRuntimeService');
    const catalog = await listCatalog();
    return (catalog.models || []).map((m) => ({ id: m.id, provider: m.provider }));
  } catch (error) {
    return [];
  }
}

module.exports = {
  createDeepseekClient,
  createQwenCloudClient,
  createGrokClient,
  resolveGrokBaseUrl,
  createOpenAiCompatibleProviderClient,
  getProviderSettings,
  upsertProviderSettings,
  deleteProviderSettings,
  getProviderModels,
  discoverProviderCapabilities,
  verifyProviderKey,
  getAllLLMModels,
  getAllEmbeddingModels,
  parseModelList,
}; 