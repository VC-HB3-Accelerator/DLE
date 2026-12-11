/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import { ref } from 'vue';

const STORE_KEY = '__dappNotificationsStore';

/**
 * Один тост на всё приложение. Состояние на globalThis — иначе Vite кладёт копию
 * модуля в async-чанк (EmailConnect) и BaseLayout не видит showErrorMessage.
 */
function getStore() {
  const g = typeof globalThis !== 'undefined' ? globalThis : window;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      notifications: ref({
        successMessage: '',
        showSuccess: false,
        errorMessage: '',
        showError: false,
        /** 'corp' — светлый тост, чёрный текст, синий mailto */
        errorVariant: null,
        errorLinkEmail: null,
      }),
      successTimeout: null,
      errorTimeout: null,
    };
  }
  return g[STORE_KEY];
}

function showSuccessMessage(message, duration = 3000) {
  const store = getStore();
  clearTimeout(store.successTimeout);
  store.notifications.value.successMessage = message;
  store.notifications.value.showSuccess = true;
  store.successTimeout = setTimeout(() => {
    store.notifications.value.showSuccess = false;
  }, duration);
}

/**
 * @param {string} message
 * @param {number} [duration=3000]
 * @param {{ variant?: 'corp'|null, linkEmail?: string|null }} [options]
 */
function showErrorMessage(message, duration = 3000, options = {}) {
  const store = getStore();
  clearTimeout(store.errorTimeout);
  store.notifications.value.errorMessage = message;
  store.notifications.value.errorVariant = options?.variant || null;
  store.notifications.value.errorLinkEmail = options?.linkEmail || null;
  store.notifications.value.showError = true;
  store.errorTimeout = setTimeout(() => {
    store.notifications.value.showError = false;
    store.notifications.value.errorVariant = null;
    store.notifications.value.errorLinkEmail = null;
  }, duration);
}

function hideSuccessMessage() {
  const store = getStore();
  clearTimeout(store.successTimeout);
  store.notifications.value.showSuccess = false;
}

function hideErrorMessage() {
  const store = getStore();
  clearTimeout(store.errorTimeout);
  store.notifications.value.showError = false;
  store.notifications.value.errorVariant = null;
  store.notifications.value.errorLinkEmail = null;
}

export function useNotifications() {
  const store = getStore();
  return {
    notifications: store.notifications,
    showSuccessMessage,
    showErrorMessage,
    hideSuccessMessage,
    hideErrorMessage,
  };
}
