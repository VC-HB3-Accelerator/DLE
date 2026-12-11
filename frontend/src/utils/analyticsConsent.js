/**
 * Согласие посетителя на обезличенную статистику посещений (cookie-баннер).
 * Сам выбор хранится в localStorage — это необходимое хранение, без него баннер показывался бы снова.
 */

import eventBus from './eventBus';

const CONSENT_KEY = 'b2b4_analytics_consent';
const CONSENT_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const ANALYTICS_CONSENT_EVENT = 'analytics-consent-changed';
export const COOKIE_SETTINGS_EVENT = 'open-cookie-settings';

/** Do Not Track / Global Privacy Control — уже отказ, баннер не нужен. */
export function analyticsBlockedByBrowser() {
  return navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
}

/** @returns {'granted'|'denied'|null} null — посетитель ещё не выбирал или выбор устарел */
export function getAnalyticsConsent() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
    if (saved?.value !== 'granted' && saved?.value !== 'denied') return null;
    if (!(Date.now() - Number(saved.at) < CONSENT_TTL_MS)) return null;
    return saved.value;
  } catch (_) {
    return null;
  }
}

export function setAnalyticsConsent(value) {
  const consent = value === 'granted' ? 'granted' : 'denied';
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ value: consent, at: Date.now() }));
  } catch (_) {
    // localStorage недоступен: выбор действует до перезагрузки страницы.
  }
  eventBus.emit(ANALYTICS_CONSENT_EVENT, consent);
}

export function onAnalyticsConsentChange(callback) {
  return eventBus.on(ANALYTICS_CONSENT_EVENT, callback);
}

export function openCookieSettings() {
  eventBus.emit(COOKIE_SETTINGS_EVENT);
}
