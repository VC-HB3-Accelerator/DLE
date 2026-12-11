/**
 * Обезличенная аналитика публичных маршрутов.
 * Стабильный случайный ID хранится только в браузере; сервер получает и хранит его хеш.
 */

import api from '../api/axios';
import {
  analyticsBlockedByBrowser,
  getAnalyticsConsent,
  onAnalyticsConsentChange,
} from '../utils/analyticsConsent';

const ENDPOINT = '/api/traffic/view';
const VISITOR_KEY = 'b2b4_traffic_visitor';
const ENTRY_KEY = 'b2b4_traffic_entry_sent';
const PUBLIC_ROUTES = new Set([
  'home',
  'blog',
  'blog-article',
  'storefront',
  'store-section',
  'store-product',
  'store-cart',
  'store-pay',
  'content-published',
  'content-published-slug',
  'public-page-view',
  'voice-call-booking',
  'conference-join',
  'connect-wallet',
]);

function randomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function visitorId() {
  try {
    const current = localStorage.getItem(VISITOR_KEY);
    if (/^[a-z0-9-]{20,80}$/i.test(current || '')) return current;
    const created = randomId();
    localStorage.setItem(VISITOR_KEY, created);
    return created;
  } catch (_) {
    return randomId();
  }
}

function forgetVisitor() {
  try {
    localStorage.removeItem(VISITOR_KEY);
  } catch (_) {
    // localStorage недоступен — ID и не сохранялся.
  }
}

function deviceKind() {
  const ua = navigator.userAgent || '';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  return /Mobi|Android|iPhone|iPod/i.test(ua) || window.innerWidth <= 768 ? 'mobile' : 'desktop';
}

function entryData() {
  try {
    if (sessionStorage.getItem(ENTRY_KEY)) return {};
    sessionStorage.setItem(ENTRY_KEY, '1');
  } catch (_) {
    // sessionStorage недоступен: безопаснее повторить источник, чем потерять первый переход.
  }
  const query = new URLSearchParams(window.location.search);
  let referrer = null;
  try {
    referrer = document.referrer ? new URL(document.referrer).origin : null;
  } catch (_) {
    referrer = null;
  }
  return {
    referrer,
    utm_source: query.get('utm_source'),
    utm_medium: query.get('utm_medium'),
    utm_campaign: query.get('utm_campaign'),
  };
}

function sendView(route) {
  const body = JSON.stringify({
    visitor_id: visitorId(),
    page: route.path,
    device: deviceKind(),
    ...entryData(),
  });
  const sent = navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }));
  if (!sent) {
    fetch(ENDPOINT, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      keepalive: true,
    }).catch(() => {});
  }
}

/** Счёт идёт только после согласия в cookie-баннере; при отказе ID посетителя удаляется из браузера. */
export function startTrafficAnalytics(router) {
  if (import.meta.env.DEV || analyticsBlockedByBrowser()) {
    forgetVisitor();
    return;
  }

  let lastPath = '';
  let stopTracking = null;
  const track = (route, failure) => {
    if (failure || !PUBLIC_ROUTES.has(route.name) || route.path === lastPath) return;
    lastPath = route.path;
    sendView(route);
  };

  const applyConsent = (consent) => {
    if (consent === 'granted') {
      if (stopTracking) return;
      lastPath = '';
      track(router.currentRoute.value);
      stopTracking = router.afterEach((to, _from, failure) => track(to, failure));
      return;
    }
    stopTracking?.();
    stopTracking = null;
    forgetVisitor();
  };

  applyConsent(getAnalyticsConsent());
  onAnalyticsConsentChange(applyConsent);
}

export async function getTrafficSummary(days) {
  const response = await api.get('/traffic/summary', { params: { days } });
  return response.data;
}
