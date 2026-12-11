/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Сводка сочетаний атрибутов видимых карточек блога (catalog_page_attr_profiles, миграция 190)
 * для каскада фильтров ленты и производная от неё сводка значений (catalog_attr_value_counts, миграция 193)
 * для каруселей и фильтров. Обновляются раз в час; пока не заполнены — запросы идут по исходным таблицам.
 */

const db = require('../db');
const logger = require('../utils/logger');

const VIEW = 'catalog_page_attr_profiles';
const COUNTS_VIEW = 'catalog_attr_value_counts';
const REFRESH_INTERVAL_MS = Number(process.env.CATALOG_PROFILES_REFRESH_MS || 60 * 60 * 1000);
const FIRST_RUN_MS = 30 * 1000;

let ready = false;
let countsReady = false;
let refreshing = null;
let timer = null;
const listeners = new Set();

async function viewState(name = VIEW) {
  const { rows } = await db.getQuery()(
    'SELECT ispopulated FROM pg_matviews WHERE matviewname = $1',
    [name]
  );
  if (!rows.length) return 'missing';
  return rows[0].ispopulated ? 'populated' : 'empty';
}

/**
 * Синхронизация флагов с pg_matviews без REFRESH.
 * Нужна до прогрева кэша: иначе getFeedCarousels идёт по сырым таблицам (минуты),
 * даже когда сводки уже заполнены, а фоновый REFRESH ещё крутится.
 */
async function syncFlagsFromDb() {
  try {
    const [state, countsState] = await Promise.all([viewState(VIEW), viewState(COUNTS_VIEW)]);
    ready = state === 'populated';
    countsReady = ready && countsState === 'populated';
    return { ready, countsReady, state, countsState };
  } catch (e) {
    logger.warn(`[catalogProfiles] sync flags: ${e.message}`);
    return { ready, countsReady, state: 'error', countsState: 'error' };
  }
}

function isReady() {
  return ready;
}

function isCountsReady() {
  return countsReady;
}

/** Колбэк после каждого обновления сводки (сброс и прогрев кэша каскада). */
function onRefreshed(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function refreshView(name) {
  const state = await viewState(name);
  if (state === 'missing') return false;
  // Первое заполнение — без CONCURRENTLY (его нельзя на пустом представлении); пока не заполнено, читателей нет
  await db.getQuery()(
    `REFRESH MATERIALIZED VIEW ${state === 'populated' ? 'CONCURRENTLY ' : ''}${name}`
  );
  return true;
}

async function refresh({ countsOnly = false } = {}) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const started = Date.now();
    // Пока REFRESH идёт — отдаём уже заполненные сводки, не сбрасываем флаги в false
    await syncFlagsFromDb();
    if (!countsOnly) {
      const ok = await refreshView(VIEW);
      if (!ok) {
        ready = false;
        countsReady = false;
        return false;
      }
      ready = true;
    }
    countsReady = await refreshView(COUNTS_VIEW);
    logger.info(`[catalogProfiles] сводка обновлена за ${Math.round((Date.now() - started) / 1000)}с`);
    for (const fn of listeners) {
      try {
        await fn();
      } catch (e) {
        logger.warn(`[catalogProfiles] после обновления: ${e.message}`);
      }
    }
    return true;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function runRefresh(options) {
  try {
    await refresh(options);
  } catch (e) {
    logger.error(`[catalogProfiles] обновление: ${e.message}`);
  }
}

function startProfilesScheduler() {
  if (timer) return;
  syncFlagsFromDb()
    .then(({ ready: r, countsReady: c, state, countsState }) => {
      logger.info(
        `[catalogProfiles] флаги: ready=${r} countsReady=${c} (${state}/${countsState})`
      );
      if (!r) setTimeout(runRefresh, FIRST_RUN_MS).unref();
      else if (!c) setTimeout(() => runRefresh({ countsOnly: true }), FIRST_RUN_MS).unref();
    })
    .catch(() => {
      setTimeout(runRefresh, FIRST_RUN_MS).unref();
    });
  timer = setInterval(runRefresh, REFRESH_INTERVAL_MS);
  timer.unref();
}

module.exports = {
  VIEW,
  COUNTS_VIEW,
  isReady,
  isCountsReady,
  syncFlagsFromDb,
  onRefreshed,
  refresh,
  startProfilesScheduler,
};
