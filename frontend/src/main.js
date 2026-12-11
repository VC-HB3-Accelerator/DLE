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

import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { createApp } from 'vue';
import App from './App.vue';
import router from './router';
import axios from 'axios';
import 'element-plus/dist/index.css';
import './assets/styles/element-plus-bridge.css';
import { i18n, setAppLocale } from './locales';
import { startWebVitals } from './utils/webVitals';
import { startTrafficAnalytics } from './services/trafficAnalyticsService';
/* Ранний импорт: один store тостов в app.js, не в async-чанке EmailConnect */
import { useNotifications } from './composables/useNotifications';
useNotifications();

/** Страховка: запросы прав в guard сами обрываются через 5 с (useScreenAccess / useActionAccess) */
const ROUTE_WAIT_MS = 8000;

// Настройка axios
axios.defaults.baseURL = '/api';
axios.defaults.withCredentials = true;

// Создаем и монтируем приложение Vue
const app = createApp(App);

const initialLocale = i18n.global.locale.value;
// Для не-ru языков переводы подгружаются отдельным чанком — монтируем после них.
const localeReady = setAppLocale(initialLocale);

app.use(i18n);
app.use(router);

// Не используем заглушки, так как сервер работает
// if (import.meta.env.DEV) {
//   Promise.all([
//     import('./mocks/chatApi.js'),
//     import('./mocks/authApi.js'),
//     import('./mocks/kanbanApi.js'),
//     import('./mocks/contractApi.js')
//   ]).catch(err => console.error('Failed to load API mocks:', err));
// }

// console.log('API URL:', axios.defaults.baseURL);
// console.log('main.js: Starting application with router');

// Глобальная обработка ошибок MetaMask
window.addEventListener('error', (event) => {
  if (event.error && event.error.message && 
      (event.error.message.includes('MetaMask extension not found') || 
       event.error.message.includes('Failed to connect to MetaMask'))) {
    console.warn('[MetaMask] Ошибка MetaMask перехвачена:', event.error.message);
    // Предотвращаем показ ошибки в консоли
    event.preventDefault();
  }
});

// Обработка необработанных промисов
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason && event.reason.message && 
      (event.reason.message.includes('MetaMask extension not found') || 
       event.reason.message.includes('Failed to connect to MetaMask'))) {
    console.warn('[MetaMask] Необработанная ошибка MetaMask перехвачена:', event.reason.message);
    // Предотвращаем показ ошибки в консоли
    event.preventDefault();
  }
});

// Монтируем, когда маршрут готов (права проверены, код страницы загружен): иначе страница мигает до проверки прав
const routeReady = Promise.race([
  router.isReady(),
  new Promise((resolve) => { setTimeout(resolve, ROUTE_WAIT_MS); }),
]);

Promise.allSettled([localeReady, routeReady]).then(() => {
  app.mount('#app');
  startWebVitals();
  startTrafficAnalytics(router);
});
// console.log('main.js: Application with router mounted');
