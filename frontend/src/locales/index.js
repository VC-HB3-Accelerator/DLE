import { createI18n } from 'vue-i18n';
import ruCore from './ru.json?locale-part=core';
import settingsRuCore from './settings.ru.json?locale-part=core';
import aboutRu from './about.ru.json';
import elementPlusRu from 'element-plus/dist/locale/ru.mjs';
import elementPlusEn from 'element-plus/dist/locale/en.mjs';

function mergeLocale(base, settings, deploy, about) {
  return {
    ...base,
    blog: { ...(base.blog || {}), about },
    settings: { ...(base.settings || {}), ...settings },
    deploy,
  };
}

// ru — язык по умолчанию и fallbackLocale: в основном бандле только то, что читают публичные страницы
// (состав — LOCALE_SPLIT в vite.config.js), служебная часть — ensureRuExtraMessages; остальные языки — по требованию.
const ru = mergeLocale(ruCore, settingsRuCore, {}, aboutRu);

const LAZY_LOCALES = {
  en: () =>
    Promise.all([
      import('./en.json'),
      import('./settings.en.json'),
      import('./deploy.en.json'),
      import('./about.en.json'),
    ]).then(([base, settings, deploy, about]) =>
      mergeLocale(base.default, settings.default, deploy.default, about.default)
    ),
};

const STORAGE_KEY = 'dle-ui-locale';
const STORAGE_EXPLICIT_KEY = 'dle-ui-locale-explicit';
const SUPPORTED = ['ru', 'en'];
const DEFAULT_LOCALE = 'ru';

function hostnameOf(hostname) {
  return String(hostname || '')
    .replace(/^www\./i, '')
    .toLowerCase();
}

export function isRuHost(hostname) {
  const host = hostnameOf(hostname);
  return host === 'ru' || host.startsWith('ru.');
}

function isLocalHost(hostname) {
  const host = hostnameOf(hostname);
  return host === 'localhost' || host === '127.0.0.1';
}

/** ru.example.com → ru; иначе DEFAULT_LOCALE (на этом сайте — ru). */
export function localeFromHostname(hostname) {
  if (isLocalHost(hostname)) {
    return localeFromEnv();
  }
  if (isRuHost(hostname)) {
    return 'ru';
  }
  return DEFAULT_LOCALE;
}

function localeFromEnv() {
  const fromEnv = import.meta.env.VITE_DEFAULT_LOCALE;
  if (fromEnv && SUPPORTED.includes(fromEnv)) {
    return fromEnv;
  }
  return DEFAULT_LOCALE;
}

function resolveInitialLocale() {
  if (typeof window === 'undefined') {
    return localeFromEnv();
  }
  const host = window.location.hostname;
  if (isRuHost(host)) {
    return 'ru';
  }
  const hostDefault = localeFromHostname(host);
  const explicit = localStorage.getItem(STORAGE_EXPLICIT_KEY) === '1';
  const stored = localStorage.getItem(STORAGE_KEY);
  if (explicit && stored && SUPPORTED.includes(stored)) {
    return stored;
  }
  return hostDefault;
}

export const i18n = createI18n({
  legacy: false,
  locale: resolveInitialLocale(),
  fallbackLocale: DEFAULT_LOCALE,
  messages: { ru },
});

export const elementPlusLocales = {
  ru: elementPlusRu,
  en: elementPlusEn,
};

const loadingLocales = new Map();
function ensureLocaleMessages(locale) {
  if (!LAZY_LOCALES[locale] || i18n.global.availableLocales.includes(locale)) {
    return Promise.resolve();
  }
  if (!loadingLocales.has(locale)) {
    const pending = LAZY_LOCALES[locale]()
      .then((messages) => {
        i18n.global.setLocaleMessage(locale, messages);
      })
      .finally(() => {
        loadingLocales.delete(locale);
      });
    loadingLocales.set(locale, pending);
  }
  return loadingLocales.get(locale);
}

let ruExtraPending = null;
/** Служебные переводы ru (настройки, контракты, контакты и т.п.) — нужны всем экранам, кроме публичных. */
export function ensureRuExtraMessages() {
  if (!ruExtraPending) {
    ruExtraPending = Promise.all([
      import('./ru.json?locale-part=extra'),
      import('./settings.ru.json?locale-part=extra'),
      import('./deploy.ru.json?locale-part=extra'),
    ])
      .then(([base, settings, deploy]) => {
        i18n.global.mergeLocaleMessage('ru', {
          ...base.default,
          settings: settings.default,
          deploy: deploy.default,
        });
      })
      .catch((error) => {
        ruExtraPending = null;
        throw error;
      });
  }
  return ruExtraPending;
}

let localeRequestSeq = 0;
/** Переводы нужного языка подгружаются до переключения, чтобы не мигали ключи/русский текст. */
export async function setAppLocale(locale, { explicit = false } = {}) {
  if (!SUPPORTED.includes(locale)) {
    return;
  }
  if (typeof window !== 'undefined' && isRuHost(window.location.hostname)) {
    locale = 'ru';
  }
  const seq = ++localeRequestSeq;
  try {
    await ensureLocaleMessages(locale);
  } catch (error) {
    console.error('[i18n] Не удалось загрузить переводы:', locale, error);
    return;
  }
  // Пока грузились переводы, пользователь мог выбрать другой язык.
  if (seq !== localeRequestSeq) {
    return;
  }
  i18n.global.locale.value = locale;
  localStorage.setItem(STORAGE_KEY, locale);
  if (explicit) {
    localStorage.setItem(STORAGE_EXPLICIT_KEY, '1');
  }
  document.documentElement.lang = locale;
}

export { STORAGE_KEY, SUPPORTED };
