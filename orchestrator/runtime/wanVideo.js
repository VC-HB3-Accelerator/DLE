'use strict';

const fs = require('fs');
const path = require('path');
const { downloadBinary } = require('./http');
const { outboundFetch } = require('./outboundFetch');
const { nativeApiBase } = require('./wanImage');

function mimeOf(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function firstVideoUrl(data) {
  const out = data?.output || data;
  if (out?.video_url) return out.video_url;
  if (out?.results?.[0]?.url) return out.results[0].url;
  if (Array.isArray(out?.results)) {
    for (const r of out.results) {
      if (r.video_url) return r.video_url;
      if (r.url && /\.mp4/i.test(r.url)) return r.url;
    }
  }
  const content = out?.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    const m = content.match(/https?:\/\/\S+\.mp4\S*/i);
    if (m) return m[0].replace(/[)>,]+$/, '');
  }
  return null;
}

async function pollTask(apiBase, apiKey, taskId, { timeoutMs = 8 * 60 * 1000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await outboundFetch(`${apiBase}/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const data = await res.json();
    if (!res.ok) {
      const error = new Error(data.message || data.code || `task HTTP ${res.status}`);
      error.status = res.status;
      error.code = data.code;
      error.headers = res.headers;
      throw error;
    }
    const status = String(data.output?.task_status || data.task_status || '').toUpperCase();
    if (status === 'SUCCEEDED' || status === 'SUCCESS') return data;
    if (status === 'FAILED' || status === 'CANCELED') {
      const error = new Error(data.output?.message || data.message || `task ${status}`);
      error.status = 502;
      error.code = data.code || 'DASHSCOPE_TASK_FAILED';
      throw error;
    }
    await sleep(4000);
  }
  const error = new Error('i2v poll timeout');
  error.status = 504;
  error.code = 'DASHSCOPE_TIMEOUT';
  throw error;
}

/**
 * Image-to-video from local hero frame (or http URL).
 */
async function generateWanI2V(prompt, destPath, { route, refPath, duration = 5 } = {}) {
  if (!route?.model || route?.adapter?.id !== 'video_synthesis' || !route.apiKey || !route.baseUrl) {
    const error = new Error('generateWanI2V requires a complete video_synthesis route');
    error.code = 'INVALID_ROUTE';
    throw error;
  }
  const model = route.model;

  let imgUrl;
  if (/^https?:\/\//i.test(refPath)) {
    imgUrl = refPath;
  } else {
    const buf = fs.readFileSync(refPath);
    if (buf.length > 9 * 1024 * 1024) throw new Error(`hero too large for i2v: ${buf.length}`);
    imgUrl = `data:${mimeOf(refPath)};base64,${buf.toString('base64')}`;
  }

  const apiBase = nativeApiBase(route.baseUrl);
  const res = await outboundFetch(`${apiBase}/services/aigc/video-generation/video-synthesis`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${route.apiKey}`,
      'Content-Type': 'application/json',
      'X-DashScope-Async': 'enable',
    },
    body: JSON.stringify({
      model,
      input: { prompt: String(prompt), img_url: imgUrl },
      parameters: {
        resolution: process.env.QWEN_VIDEO_RESOLUTION || '720P',
        duration: Number(duration) || 5,
        prompt_extend: true,
        watermark: false,
      },
    }),
  });
  const data = await res.json();
  if (!res.ok || (data.code && !data.output?.task_id)) {
    const error = new Error(data.message || data.code || `HTTP ${res.status}`);
    error.status = res.status;
    error.code = data.code;
    error.headers = res.headers;
    throw error;
  }
  const taskId = data.output?.task_id;
  if (!taskId) throw new Error('video_synthesis: no task_id');
  const done = await pollTask(apiBase, route.apiKey, taskId);
  const videoUrl = firstVideoUrl(done);
  if (!videoUrl) throw new Error('video_synthesis: no video url');
  const dl = await downloadBinary(videoUrl, destPath, {
    maxBytes: 80 * 1024 * 1024,
    timeoutMs: 180000,
  });
  return { ...dl, provider: route.provider, model, taskId };
}

module.exports = { generateWanI2V };
