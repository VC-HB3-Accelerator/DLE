/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Поток санитизации HTML CMS: DOMPurify + jsdom (запускается из utils/sanitizeCmsHtml.js).
 */

const { parentPort, workerData } = require('worker_threads');
const createDOMPurify = require('dompurify');
const { JSDOM } = require('jsdom');

const { config, windowMaxUses } = workerData;

let purifierWindow = null;
let purifier = null;
let uses = 0;

function isAllowedCmsIframeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      (host === 'www.youtube.com'
        || host === 'youtube.com'
        || host === 'www.youtube-nocookie.com')
      && /^\/embed\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
    ) {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

// Окно jsdom тормозит с каждым sanitize — пересоздаём; утечку памяти снимает перезапуск потока
function getPurifier() {
  if (purifier && uses >= windowMaxUses) {
    purifierWindow.close();
    purifier = null;
  }
  if (!purifier) {
    purifierWindow = new JSDOM('').window;
    purifier = createDOMPurify(purifierWindow);
    purifier.addHook('afterSanitizeAttributes', (node) => {
      if (String(node.nodeName || '').toLowerCase() !== 'iframe') return;
      if (!isAllowedCmsIframeUrl(node.getAttribute('src'))) {
        node.remove();
        return;
      }
      node.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
      node.setAttribute('referrerpolicy', 'no-referrer');
      node.setAttribute('loading', 'lazy');
    });
    uses = 0;
  }
  uses += 1;
  return purifier;
}

parentPort.on('message', ({ id, html }) => {
  try {
    parentPort.postMessage({ id, html: getPurifier().sanitize(html, config) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message || String(error) });
  }
});
