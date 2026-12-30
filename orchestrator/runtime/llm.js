'use strict';

const { outboundFetch } = require('./outboundFetch');

/**
 * OpenAI-compatible chat (DeepSeek / Qwen MaaS).
 */

/** Расход токенов из ответа OpenAI-формата: вход, выход, из них вход из кэша. */
function readUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = Number(usage.prompt_tokens) || 0;
  const output = Number(usage.completion_tokens) || 0;
  const cached = Number(usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens) || 0;
  if (!input && !output) return null;
  return { input, output, cached: Math.min(cached, input) };
}

async function chatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  temperature = 0.3,
  maxTokens = 4000,
  json = false,
  tools = null,
  toolChoice = 'auto',
  onDelta = null,
  signal = undefined,
}) {
  const root = String(baseUrl || '').replace(/\/+$/, '');
  const url = `${root}/chat/completions`;
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (json) body.response_format = { type: 'json_object' };
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools;
    body.tool_choice = toolChoice || 'auto';
  }
  const streaming = typeof onDelta === 'function';
  if (streaming) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }

  const res = await outboundFetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
  if (streaming && res.ok && res.body) return readStream(res, model, onDelta);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const err = new Error(`LLM non-JSON ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error?.message || data.message || `LLM HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  const message = data.choices?.[0]?.message || {};
  return {
    content: String(message.content || ''),
    message,
    raw: data,
    model: data.model || model,
    usage: readUsage(data.usage),
  };
}

/** SSE OpenAI-формата: текст отдаётся в onDelta по кускам, вызовы собираются по index. */
async function readStream(res, model, onDelta) {
  const decoder = new TextDecoder();
  const calls = [];
  let content = '';
  let reasoning = '';
  let lastModel = model;
  let buffer = '';
  let finishReason = null;
  let usage = null;

  const consume = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return;
    }
    if (chunk.error) {
      const err = new Error(chunk.error.message || 'LLM stream error');
      err.status = 502;
      err.data = chunk;
      throw err;
    }
    if (chunk.model) lastModel = chunk.model;
    usage = readUsage(chunk.usage) || usage;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (delta.reasoning_content) reasoning += delta.reasoning_content;
    if (delta.content) {
      content += delta.content;
      onDelta(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      const i = Number.isInteger(part.index) ? part.index : calls.length;
      const call = calls[i] || (calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
    }
  };

  for await (const piece of res.body) {
    buffer += decoder.decode(piece, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      consume(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer) consume(buffer);

  const toolCalls = calls.filter(Boolean);
  const message = {
    role: 'assistant',
    content,
    ...(reasoning ? { reasoning_content: reasoning } : {}),
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
  };
  return {
    content,
    message,
    raw: { streamed: true, finish_reason: finishReason },
    model: lastModel,
    usage,
  };
}

function parseJsonLoose(text) {
  const raw = String(text || '').trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1].trim() : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

function providersFromEnv() {
  return {
    deepseek: {
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
      model: process.env.DEEPSEEK_MODEL,
    },
    qwen_token: {
      apiKey: process.env.QWEN_TOKEN_API_KEY,
      baseUrl: process.env.QWEN_TOKEN_BASE_URL,
      model: process.env.QWEN_CHAT_MODEL,
      visionModel: process.env.QWEN_VISION_MODEL,
    },
    qwen_paygo: {
      apiKey: process.env.QWEN_PAYGO_API_KEY,
      baseUrl: process.env.QWEN_PAYGO_BASE_URL,
      model: process.env.QWEN_CHAT_MODEL,
      visionModel: process.env.QWEN_VISION_MODEL,
    },
  };
}

function pickProvider(name) {
  const all = providersFromEnv();
  const p = all[name];
  if (!p?.apiKey || !p?.baseUrl) {
    throw new Error(`Provider ${name} missing apiKey/baseUrl in env`);
  }
  return p;
}

async function chatWith(providerName, messages, opts = {}) {
  const p = pickProvider(providerName);
  const model = opts.vision ? (p.visionModel || p.model) : (opts.model || p.model);
  if (!model) {
    const error = new Error(`Provider ${providerName} requires explicit chat/vision model`);
    error.code = 'MODEL_ROUTE_REQUIRED';
    throw error;
  }
  return chatCompletion({
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    model,
    messages,
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
    json: opts.json,
  });
}

module.exports = {
  chatCompletion,
  readUsage,
  parseJsonLoose,
  providersFromEnv,
  pickProvider,
  chatWith,
};
