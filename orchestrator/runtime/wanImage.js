'use strict';

const fs = require('fs');
const path = require('path');
const { downloadBinary } = require('./http');
const { outboundFetch } = require('./outboundFetch');

function nativeApiBase(compatUrl) {
  const raw = String(compatUrl || '').trim().replace(/\/+$/, '');
  if (/\/compatible-mode\/v1$/i.test(raw)) {
    return raw.replace(/\/compatible-mode\/v1$/i, '/api/v1');
  }
  if (/\/api\/v1$/i.test(raw)) return raw;
  return `${raw}/api/v1`;
}

function compatRoot(compatUrl) {
  return String(compatUrl || '').replace(/\/+$/, '');
}

function mimeOf(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  return 'image/jpeg';
}

function extractImageUrl(data) {
  if (Array.isArray(data?.data) && data.data[0]?.url) return data.data[0].url;
  const content =
    data.output?.choices?.[0]?.message?.content || data.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    const block = content.find((c) => (c.type === 'image' && c.image) || c.image);
    if (block?.image) return block.image;
  }
  if (typeof content === 'string') {
    const m = content.match(/https?:\/\/\S+\.(?:png|jpe?g|webp)/i);
    if (m) return m[0].replace(/[)>,]+$/, '');
  }
  const results = data.output?.results || data.output?.choices;
  if (Array.isArray(results)) {
    for (const r of results) {
      if (r.url) return r.url;
      if (r.image) return r.image;
    }
  }
  return null;
}

function resolveRef({ refPath, refUrl }, maxInline) {
  let refDataUri = null;
  let refHttpUrl = null;
  if (refUrl && /^https?:\/\//i.test(refUrl)) {
    refHttpUrl = refUrl;
  } else if (refPath) {
    if (/^https?:\/\//i.test(refPath)) {
      refHttpUrl = refPath;
    } else if (fs.existsSync(refPath)) {
      const buf = fs.readFileSync(refPath);
      if (buf.length > maxInline) {
        throw new Error(`ref too large for i2i inline: ${buf.length}`);
      }
      refDataUri = `data:${mimeOf(refPath)};base64,${buf.toString('base64')}`;
    } else {
      throw new Error(`ref not found: ${refPath}`);
    }
  }
  return refHttpUrl || refDataUri;
}

/**
 * OpenAI-compatible Images API (legacy). qwen-image-3* идёт через multimodal —
 * на token-plan /images/generations даёт 404.
 */
async function generateViaImagesGenerations(p, model, prompt, imageInput, destPath) {
  const root = compatRoot(p.baseUrl);
  const body = {
    model,
    prompt: String(prompt),
    n: 1,
    size: 'auto',
    prompt_extend: true,
    prompt_extend_mode: 'direct',
    enable_thinking: false,
    watermark: false,
  };
  if (imageInput) body.image = imageInput;

  const res = await outboundFetch(`${root}/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${p.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(
      data.message || data.error?.message || `images/generations HTTP ${res.status}`
    );
    error.status = res.status;
    error.code = data.code || data.error?.code;
    error.headers = res.headers;
    throw error;
  }
  const imageUrl = extractImageUrl(data);
  if (!imageUrl) throw new Error('images/generations: no image url in response');
  return downloadBinary(imageUrl, destPath);
}

/**
 * Native multimodal-generation (Wan / older Qwen image).
 * I2I content order: image(s) then text.
 */
async function generateViaMultimodal(p, model, prompt, imageInput, destPath) {
  const apiBase = nativeApiBase(p.baseUrl);
  const content = [];
  if (imageInput) content.push({ image: imageInput });
  content.push({ text: String(prompt) });

  const res = await outboundFetch(`${apiBase}/services/aigc/multimodal-generation/generation`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${p.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      input: { messages: [{ role: 'user', content }] },
      parameters: {
        n: 1,
        size: '1K',
        watermark: false,
        prompt_extend: true,
        thinking_mode: false,
        enable_thinking: false,
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.message || data.code || `multimodal HTTP ${res.status}`);
    error.status = res.status;
    error.code = data.code;
    error.headers = res.headers;
    throw error;
  }
  const imageUrl = extractImageUrl(data);
  if (!imageUrl) throw new Error('multimodal: no image url in response');
  return downloadBinary(imageUrl, destPath);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateViaAsyncT2i(p, model, prompt, destPath) {
  const apiBase = nativeApiBase(p.baseUrl);
  const submitted = await outboundFetch(`${apiBase}/services/aigc/text2image/image-synthesis`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${p.apiKey}`,
      'Content-Type': 'application/json',
      'X-DashScope-Async': 'enable',
    },
    body: JSON.stringify({
      model,
      input: { prompt: String(prompt) },
      parameters: { size: '1280*1280', n: 1 },
    }),
  });
  const submittedData = await submitted.json().catch(() => ({}));
  if (!submitted.ok || !submittedData.output?.task_id) {
    const error = new Error(
      submittedData.message || submittedData.code || `text2image HTTP ${submitted.status}`
    );
    error.status = submitted.status;
    error.code = submittedData.code;
    error.headers = submitted.headers;
    throw error;
  }

  const deadline = Date.now() + 4 * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(2500);
    const response = await outboundFetch(
      `${apiBase}/tasks/${encodeURIComponent(submittedData.output.task_id)}`,
      { headers: { Authorization: `Bearer ${p.apiKey}` } }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || data.code || `task HTTP ${response.status}`);
      error.status = response.status;
      error.code = data.code;
      error.headers = response.headers;
      throw error;
    }
    const status = String(data.output?.task_status || data.task_status || '').toUpperCase();
    if (status === 'SUCCEEDED') {
      const imageUrl = extractImageUrl(data);
      if (!imageUrl) throw new Error('text2image: no image url in response');
      return downloadBinary(imageUrl, destPath);
    }
    if (status === 'FAILED' || status === 'CANCELED') {
      const error = new Error(data.output?.message || data.message || `task ${status}`);
      error.status = 502;
      error.code = data.code || 'DASHSCOPE_TASK_FAILED';
      throw error;
    }
  }
  const error = new Error('text2image poll timeout');
  error.status = 504;
  error.code = 'DASHSCOPE_TIMEOUT';
  throw error;
}

/**
 * Generate / edit image via Qwen Cloud (Wan 2.7 or qwen-image-3.0*).
 * With refPath → i2i (preferred). Without ref → t2i (lab only).
 */
async function generateWanImage(
  prompt,
  destPath,
  { route, refPath = null, refUrl = null } = {}
) {
  if (!route?.model || !route?.adapter?.id || !route?.apiKey || !route?.baseUrl) {
    const error = new Error('generateWanImage requires a complete route');
    error.code = 'INVALID_ROUTE';
    throw error;
  }
  const p = { apiKey: route.apiKey, baseUrl: route.baseUrl };
  const model = route.model;
  const textPrompt = String(prompt);
  const maxInline = Number(process.env.QWEN_I2I_MAX_REF_BYTES || 2.2 * 1024 * 1024);
  const imageInput = resolveRef({ refPath, refUrl }, maxInline);

  switch (route.adapter.id) {
    case 'images_generations':
      return await generateViaImagesGenerations(p, model, textPrompt, imageInput, destPath);
    case 'multimodal_image':
      return await generateViaMultimodal(p, model, textPrompt, imageInput, destPath);
    case 'async_t2i':
      return await generateViaAsyncT2i(p, model, textPrompt, destPath);
    default: {
      const error = new Error(`Unsupported image adapter: ${route.adapter.id}`);
      error.code = 'ADAPTER_UNAVAILABLE';
      throw error;
    }
  }
}

module.exports = { generateWanImage, nativeApiBase };
