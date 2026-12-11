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
 * Web Vitals реальных посетителей (LCP, CLS, INP, FCP, TTFB) → POST /api/vitals.
 * Метрики относятся к странице входа (полная загрузка), а не к SPA-переходам.
 * Без персональных данных: путь без query, тип устройства, тип сети.
 */

const ENDPOINT = '/api/vitals';
const MOBILE_MAX_WIDTH = 768;

const queue = new Map();
let landingPath = '';

function flush() {
  if (!queue.size) return;
  const body = JSON.stringify({
    page: landingPath,
    device: window.innerWidth <= MOBILE_MAX_WIDTH ? 'mobile' : 'desktop',
    connection: navigator.connection?.effectiveType || null,
    metrics: [...queue.values()],
  });
  queue.clear();
  const sent = navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }));
  if (!sent) {
    fetch(ENDPOINT, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {});
  }
}

function push(metric) {
  queue.set(metric.id, {
    name: metric.name,
    value: metric.value,
    rating: metric.rating,
    nav: metric.navigationType,
  });
}

export function startWebVitals() {
  if (import.meta.env.DEV) return;
  landingPath = window.location.pathname;

  const load = () => {
    import('web-vitals')
      .then(({ onLCP, onCLS, onINP, onFCP, onTTFB }) => {
        onLCP(push);
        onCLS(push);
        onINP(push);
        onFCP(push);
        onTTFB(push);
      })
      .catch(() => {});
  };
  if (document.readyState === 'complete') load();
  else window.addEventListener('load', load, { once: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
}
