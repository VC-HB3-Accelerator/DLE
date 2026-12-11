/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Окно агента: ход отдаётся ведущему (orchLeadLoop).
 * Здесь же генерация картинок и видео (DashScope / Qwen Cloud) с записью в content_media.
 */

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const logger = require('../utils/logger');
const { getProviderSettings } = require('./aiProviderSettingsService');
const contentMediaStore = require('./contentMediaStore');
const mediaAgentSkills = require('./agentSkillsService');
const orchJobStore = require('./orchJobStore');
const { safeFetchBuffer } = require('../utils/safeHttpFetch');

const QWEN_COMPAT_DEFAULT = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
const JOBS = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function compatRoot(compatUrl) {
  return String(compatUrl || QWEN_COMPAT_DEFAULT).trim().replace(/\/+$/, '');
}

function extractCompatImageUrl(data) {
  if (Array.isArray(data?.data) && data.data[0]?.url) return data.data[0].url;
  const content =
    data?.output?.choices?.[0]?.message?.content || data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    const block = content.find((c) => (c.type === 'image' && c.image) || c.image);
    if (block?.image) return block.image;
  }
  return firstImageUrl(data);
}

function providerError(data, status, headers, fallback) {
  const err = new Error(data?.message || data?.error?.message || data?.code || fallback);
  err.status = Number(status) || 502;
  err.code = data?.code || data?.error?.code;
  err.headers = headers;
  return err;
}

async function generateViaImagesApi({ route, prompt, size, reference }) {
  const root = compatRoot(route.baseUrl);
  const { data, status, headers } = await axios.post(
    `${root}/images/generations`,
    {
      model: route.model,
      prompt: String(prompt),
      n: 1,
      size: size && String(size).includes('*') ? 'auto' : (size || 'auto'),
      prompt_extend: true,
      prompt_extend_mode: 'direct',
      enable_thinking: false,
      watermark: false,
      ...(reference ? { image: `data:${reference.mime};base64,${reference.base64}` } : {}),
    },
    {
      headers: dashHeaders(route.apiKey),
      timeout: 180000,
      validateStatus: () => true,
    }
  );
  if (status >= 400) {
    throw providerError(data, status, headers, `images/generations HTTP ${status}`);
  }
  const url = extractCompatImageUrl(data);
  if (!url) throw new Error('images/generations: нет URL картинки');
  return { url, model: route.model };
}

async function generateViaMultimodalImage({ route, prompt, size, reference }) {
  const apiBase = nativeApiBase(route.baseUrl);
  const { data, status, headers } = await axios.post(
    `${apiBase}/services/aigc/multimodal-generation/generation`,
    {
      model: route.model,
      input: {
        messages: [{
          role: 'user',
          content: [
            ...(reference
              ? [{ image: `data:${reference.mime};base64,${reference.base64}` }]
              : []),
            { text: String(prompt) },
          ],
        }],
      },
      parameters: {
        n: 1,
        size: size || '1280*1280',
        watermark: false,
        prompt_extend: true,
        enable_thinking: false,
      },
    },
    {
      headers: dashHeaders(route.apiKey),
      timeout: 180000,
      validateStatus: () => true,
    }
  );
  if (status >= 400 || (data?.code && !extractCompatImageUrl(data))) {
    throw providerError(data, status >= 400 ? status : 502, headers, `multimodal HTTP ${status}`);
  }
  const url = extractCompatImageUrl(data);
  if (!url) throw new Error('multimodal: нет URL картинки');
  return { url, model: route.model };
}

async function generateViaAsyncT2i({ route, prompt, size, reference }) {
  if (reference) {
    const error = new Error('Выбранный adapter не поддерживает исходное изображение');
    error.code = 'ROUTE_UNAVAILABLE';
    throw error;
  }
  const apiBase = nativeApiBase(route.baseUrl);
  const taskId = await submitAsync({
    apiBase,
    apiKey: route.apiKey,
    pathSuffix: '/services/aigc/text2image/image-synthesis',
    model: route.model,
    input: { prompt },
    parameters: { size: size || '1280*1280', n: 1 },
  });
  const done = await pollDashScopeTask({
    apiBase,
    apiKey: route.apiKey,
    taskId,
    timeoutMs: 4 * 60 * 1000,
  });
  const url = firstImageUrl(done);
  if (!url) throw new Error('Нет URL картинки в ответе');
  return { url, model: route.model };
}

async function generateImage({ route, prompt, size, reference }) {
  switch (route.adapter.id) {
    case 'images_generations':
      return generateViaImagesApi({ route, prompt, size, reference });
    case 'multimodal_image':
      return generateViaMultimodalImage({ route, prompt, size, reference });
    case 'async_t2i':
      return generateViaAsyncT2i({ route, prompt, size, reference });
    default: {
      const error = new Error(`Неподдерживаемый image adapter: ${route.adapter.id}`);
      error.code = 'ADAPTER_UNAVAILABLE';
      throw error;
    }
  }
}

async function generateVideo({ route, prompt, duration }) {
  if (route.adapter.id !== 'video_synthesis') {
    const error = new Error(`Неподдерживаемый video adapter: ${route.adapter.id}`);
    error.code = 'ADAPTER_UNAVAILABLE';
    throw error;
  }
  const apiBase = nativeApiBase(route.baseUrl);
  const taskId = await submitAsync({
    apiBase,
    apiKey: route.apiKey,
    pathSuffix: '/services/aigc/video-generation/video-synthesis',
    model: route.model,
    input: { prompt },
    parameters: { duration: Number(duration) || 5 },
  });
  const done = await pollDashScopeTask({
    apiBase,
    apiKey: route.apiKey,
    taskId,
    timeoutMs: 8 * 60 * 1000,
  });
  const url = firstVideoUrl(done);
  if (!url) throw new Error('Нет URL видео в ответе');
  return { url, model: route.model };
}
function gcJobs() {
  const now = Date.now();
  for (const [id, job] of JOBS.entries()) {
    if (now - (job.createdAt || 0) > JOB_TTL_MS) JOBS.delete(id);
  }
}

function nativeApiBase(compatUrl) {
  const raw = String(compatUrl || QWEN_COMPAT_DEFAULT).trim().replace(/\/+$/, '');
  if (/\/compatible-mode\/v1$/i.test(raw)) {
    return raw.replace(/\/compatible-mode\/v1$/i, '/api/v1');
  }
  if (/dashscope/i.test(raw)) {
    if (raw.endsWith('/api/v1')) return raw;
    return `${raw}/api/v1`;
  }
  return 'https://dashscope-intl.aliyuncs.com/api/v1';
}

function dashHeaders(apiKey, extra = {}) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function pollDashScopeTask({ apiBase, apiKey, taskId, timeoutMs }) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2500));
    const { data, status: httpStatus, headers } = await axios.get(
      `${apiBase}/tasks/${encodeURIComponent(taskId)}`,
      {
      headers: dashHeaders(apiKey),
      timeout: 30000,
      validateStatus: () => true,
      }
    );
    if (httpStatus >= 400) {
      throw providerError(data, httpStatus, headers, `DashScope task HTTP ${httpStatus}`);
    }
    const status = data?.output?.task_status || data?.task_status;
    if (status === 'SUCCEEDED') return data;
    if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
      const err = new Error(data?.output?.message || data?.message || `DashScope task ${status}`);
      err.status = 502;
      err.code = 'DASHSCOPE_TASK_FAILED';
      throw err;
    }
  }
  const err = new Error('Генерация слишком долгая, попробуйте ещё раз');
  err.status = 504;
  err.code = 'DASHSCOPE_TIMEOUT';
  throw err;
}

function firstImageUrl(payload) {
  return payload?.output?.results?.[0]?.url
    || payload?.output?.choices?.[0]?.message?.content?.find?.((c) => c?.image)?.image
    || payload?.output?.choices?.[0]?.message?.content?.[0]?.image
    || null;
}

function firstVideoUrl(payload) {
  return payload?.output?.video_url
    || payload?.output?.results?.[0]?.url
    || null;
}

async function submitAsync({ apiBase, apiKey, pathSuffix, model, input, parameters }) {
  const { data, status, headers } = await axios.post(
    `${apiBase}${pathSuffix}`,
    { model, input, parameters },
    {
      headers: dashHeaders(apiKey, { 'X-DashScope-Async': 'enable' }),
      timeout: 60000,
      validateStatus: () => true,
    }
  );
  if (status >= 400 || (data?.code && !data?.output?.task_id)) {
    throw providerError(data, status >= 400 ? status : 502, headers, `DashScope HTTP ${status}`);
  }
  const taskId = data?.output?.task_id;
  if (!taskId) {
    const err = new Error(data?.message || 'DashScope не вернул task_id');
    err.status = 502;
    err.code = 'DASHSCOPE_NO_TASK';
    throw err;
  }
  return taskId;
}

async function ingestRemoteUrl({
  url,
  fileName,
  mimeHint,
  ownerUserId,
  authorAddress,
  idempotencyKey,
}) {
  const res = await safeFetchBuffer(url, {
    timeoutMs: 180000,
    maxBytes: 80 * 1024 * 1024,
    maxRedirects: 3,
    allowedContentTypes: ['image/', 'video/'],
    headers: { Accept: 'image/*,video/*;q=0.9' },
  });
  const mime = String(res.contentType || mimeHint || 'application/octet-stream')
    .split(';')[0]
    .trim();
  const ext = mime.includes('png') ? '.png'
    : mime.includes('webp') ? '.webp'
      : mime.includes('mp4') ? '.mp4'
        : mime.includes('webm') ? '.webm'
          : mime.includes('jpeg') ? '.jpg'
            : path.extname(fileName || '') || (mime.startsWith('video/') ? '.mp4' : '.jpg');
  const tmp = path.join(os.tmpdir(), `media-agent-${crypto.randomUUID()}${ext}`);
  await fsp.writeFile(tmp, res.body);
  const stat = await fsp.stat(tmp);
  try {
    const { row } = await contentMediaStore.ingestOneShotFromPath({
      tmpPath: tmp,
      originalName: fileName || `ai${ext}`,
      mimeType: mime,
      size: stat.size,
      authorAddress: authorAddress || 'media-agent',
      ownerUserId,
      idempotencyKey,
    });
    return contentMediaStore.uploadResponse(row);
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    if (e.code === 'USE_CHUNKED_UPLOAD') {
      const err = new Error('Сгенерированный файл слишком большой для прямой записи');
      err.status = 413;
      err.expose = true;
      err.code = e.code;
      throw err;
    }
    throw e;
  }
}

async function putJob(job) {
  gcJobs();
  JOBS.set(job.id, job);
  await orchJobStore.saveJob(job);
  return job;
}

async function getJob(id) {
  gcJobs();
  const key = String(id || '');
  const cached = JOBS.get(key);
  if (cached) return cached;
  const restored = await orchJobStore.getJob(key);
  if (restored) JOBS.set(key, restored);
  return restored;
}

async function cancelJob(id) {
  const job = await getJob(id);
  if (!job) return null;
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
    return publicJob(job);
  }
  job.status = 'cancelled';
  job.error = 'Отменено новым сообщением редактора';
  job.updatedAt = Date.now();
  await putJob(job);
  logger.info(`[mediaAgent] job ${job.id} cancelled`);
  return publicJob(job);
}

function absMediaPath(rel) {
  const root = path.join(__dirname, '..');
  return path.resolve(root, String(rel || ''));
}

async function imagesFromDriveIds(ids, ownerUserId) {
  const list = Array.isArray(ids) ? ids : [];
  const owner = Number(ownerUserId);
  if (!Number.isInteger(owner) || owner <= 0) return [];
  const out = [];
  for (const rawId of list.slice(0, 4)) {
    const row = await contentMediaStore.loadReadyMetaById(rawId);
    if (!row || Number(row.owner_user_id) !== owner) continue;
    if (!String(row.mime_type || '').startsWith('image/')) continue;
    if (!row.file_path) continue;
    try {
      const abs = absMediaPath(row.file_path);
      const buf = await fsp.readFile(abs);
      if (!buf.length || buf.length > 8 * 1024 * 1024) continue;
      out.push({ mime: row.mime_type, base64: buf.toString('base64') });
    } catch (e) {
      logger.warn(`[mediaAgent] drive id ${rawId}: ${e.message}`);
    }
  }
  return out;
}

function parseIdList(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list.map((x) => parseInt(x, 10)).filter((n) => n > 0).slice(0, 4);
}

/** CSV из окна агента — обычный файл хода: ведущий читает его file.parse или пускает в пакет. */
function csvDocument(csvText, sourceFile) {
  const text = String(csvText || '');
  if (!text.trim()) return null;
  return {
    buffer: Buffer.from(text, 'utf8'),
    filename: sourceFile || 'upload.csv',
    mime: 'text/csv',
    text,
  };
}

async function startTurn(input) {
  const text = String(input.message || '').trim();
  const csv = csvDocument(input.csvText, input.sourceFile);
  const documents = [...(input.documents || []), ...(csv ? [csv] : [])].slice(0, 4);
  if (!text && !(input.images && input.images.length) && !documents.length) {
    const err = new Error('Напишите описание или приложите пример');
    err.status = 400;
    err.expose = true;
    err.code = 'EMPTY_TURN';
    throw err;
  }
  const lead = require('./orchLeadLoop');
  const result = await lead.startTurn({
    message: text,
    history: input.history,
    documents,
    images: input.images || [],
    ownerUserId: input.ownerUserId,
    sessionId: input.sessionId,
    skill: input.skillId ? await mediaAgentSkills.getSkillPrompt(input.skillId) : '',
    mentions: input.mentions || [],
    planMode: Boolean(input.planMode),
    model: String(input.leadModel || ''),
    can: input.can,
  }, { ...(input.leadHooks || {}), background: input.background === true });
  logger.info('[media-agent] lead turn', { job: result.job?.id || null, status: result.job?.status || null });
  return result;
}

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    kind: job.kind,
    media: job.media || null,
    error: job.error || null,
    code: job.code || null,
  };
}

function filesToDocuments(files) {
  const out = [];
  for (const f of files || []) {
    const mime = String(f.mimetype || '');
    const name = String(f.originalname || '');
    if (mime.startsWith('image/')) continue;
    if (!f.buffer || !f.buffer.length || f.buffer.length > 8 * 1024 * 1024) continue;
    out.push({
      buffer: f.buffer,
      filename: name,
      mime,
      text: /csv|text\//i.test(mime) || /\.(csv|tsv|txt)$/i.test(name)
        ? f.buffer.toString('utf8')
        : '',
    });
    if (out.length >= 4) break;
  }
  return out;
}

function filesToImages(files) {
  const out = [];
  for (const f of files || []) {
    const mime = String(f.mimetype || '');
    if (!mime.startsWith('image/')) continue;
    const buf = f.buffer;
    if (!buf || !buf.length || buf.length > 8 * 1024 * 1024) continue;
    out.push({
      mime,
      base64: buf.toString('base64'),
    });
    if (out.length >= 4) break;
  }
  return out;
}

function parseHistory(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }))
    .slice(-8);
}

async function hasQwenKey() {
  const s = await getProviderSettings('qwencloud').catch(() => null);
  return Boolean(s?.api_key);
}

module.exports = {
  startTurn,
  getJob,
  publicJob,
  cancelJob,
  generateImage,
  generateVideo,
  storeGeneratedFrame: ingestRemoteUrl,
  filesToImages,
  filesToDocuments,
  imagesFromDriveIds,
  parseHistory,
  parseIdList,
  hasQwenKey,
};
