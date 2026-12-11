/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Санитизация HTML CMS на сервере (DOMPurify + jsdom).
 * Настройки повторяют frontend/src/utils/sanitizeCmsHtml.js — статический HTML
 * пре-рендера должен совпадать с тем, что показывает v-html.
 */

const path = require('path');
const { Worker } = require('worker_threads');

const CMS_HTML_SANITIZE = {
  ADD_TAGS: ['video', 'source', 'img', 'iframe', 'pre', 'code'],
  ADD_ATTR: [
    'controls',
    'autoplay',
    'loop',
    'muted',
    'poster',
    'preload',
    'playsinline',
    'src',
    'alt',
    'title',
    'width',
    'height',
    'style',
    'class',
    'loading',
    'frameborder',
    'allowfullscreen',
    'allow',
  ],
  ALLOW_DATA_ATTR: true,
  KEEP_CONTENT: true,
};

// jsdom (createNodeIterator в DOMPurify) не отдаёт ~50–110 КБ на каждый sanitize даже после window.close():
// на 1,7 млн страниц пре-рендера это десятки ГБ. Очистка — в отдельном потоке, поток перезапускается.
// jsdom 27 требует Node >= 20.19 (require ESM); jsdom 28+ тянет undici 7, а в resolutions закреплён undici 6.
const WORKER_PATH = path.join(__dirname, 'sanitizeCmsHtmlWorker.js');
const WORKER_MAX_JOBS = 2000;
const WINDOW_MAX_USES = 200;
const WORKER_HEAP_LIMIT_MB = 768;

let current = null;
let nextJobId = 1;

function startWorker() {
  const worker = new Worker(WORKER_PATH, {
    workerData: { config: CMS_HTML_SANITIZE, windowMaxUses: WINDOW_MAX_USES },
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_LIMIT_MB },
  });
  const state = { worker, jobs: 0, pending: new Map(), retired: false };

  const failPending = (error) => {
    for (const { reject } of state.pending.values()) reject(error);
    state.pending.clear();
  };

  worker.on('message', ({ id, html, error }) => {
    const job = state.pending.get(id);
    if (!job) return;
    state.pending.delete(id);
    if (error) job.reject(new Error(`sanitizeCmsHtml: ${error}`));
    else job.resolve(html);
    if (state.pending.size === 0) {
      if (state.retired) worker.terminate();
      else worker.unref();
    }
  });
  worker.on('error', (error) => {
    if (current === state) current = null;
    failPending(error);
  });
  worker.on('exit', (code) => {
    if (current === state) current = null;
    failPending(new Error(`sanitizeCmsHtml: поток завершился (код ${code})`));
  });
  worker.unref();
  return state;
}

function runInWorker(html) {
  if (current && current.jobs >= WORKER_MAX_JOBS) {
    current.retired = true;
    if (current.pending.size === 0) current.worker.terminate();
    current = null;
  }
  if (!current) current = startWorker();

  const state = current;
  state.jobs += 1;
  const id = nextJobId++;
  return new Promise((resolve, reject) => {
    state.pending.set(id, { resolve, reject });
    state.worker.ref();
    state.worker.postMessage({ id, html });
  });
}

function isLocalCmsMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const configuredBase = process.env.BASE_URL || process.env.FRONTEND_URL || 'https://local.invalid';
    const base = new URL(configuredBase);
    const parsed = new URL(url, base);
    if (parsed.origin !== base.origin) return false;
    return (
      /^\/api\/uploads\/media\/\d+\/file\/?$/i.test(parsed.pathname)
      || /^\/api\/v\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
      || /^\/v\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
    );
  } catch (_) {
    return false;
  }
}

function rewriteLocalVideoIframes(html) {
  return String(html || '').replace(
    /<iframe([^>]*?)src=["']([^"']+)["']([^>]*?)><\/iframe>/gi,
    (match, _attrs1, url) => {
      if (isLocalCmsMediaUrl(url)) {
        return `<video controls class="ql-video" style="max-width: 100%; width: 100%; height: auto; min-height: 400px; border-radius: 8px; margin: 1.5rem 0; display: block;" src="${url}"></video>`;
      }
      return match;
    }
  );
}

/**
 * @param {string} content
 * @returns {Promise<string>}
 */
async function sanitizeCmsHtml(content) {
  if (!content || typeof content !== 'string') return '';
  return runInWorker(rewriteLocalVideoIframes(content));
}

/** JSON для <script type="application/ld+json">: `<` не даёт закрыть тег. */
function jsonLdString(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

module.exports = { sanitizeCmsHtml, jsonLdString, isLocalCmsMediaUrl, CMS_HTML_SANITIZE };
