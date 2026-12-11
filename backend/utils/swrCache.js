/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * In-memory кеш stale-while-revalidate: после TTL отдаём прошлое значение,
 * пересборка идёт в фоне; одновременные промахи ждут один расчёт.
 */

const registry = new Set();

function createSwrCache({ ttlMs = 30000, maxEntries = 50 } = {}) {
  const map = new Map();

  function refresh(key, entry, compute) {
    const gen = entry.gen;
    entry.pending = Promise.resolve()
      .then(compute)
      .then((value) => {
        entry.value = value;
        // Сброс во время расчёта: результат мог прочитать данные до правки — сразу снова устаревший
        entry.expires = entry.gen === gen ? Date.now() + ttlMs : 0;
        entry.pending = null;
        return value;
      }, (error) => {
        entry.pending = null;
        if (entry.value === undefined && map.get(key) === entry) map.delete(key);
        throw error;
      });
    if (entry.value !== undefined) entry.pending.catch(() => {});
    return entry.pending;
  }

  const cache = {
    async get(key, compute) {
      let entry = map.get(key);
      if (entry && entry.value !== undefined) {
        if (entry.expires <= Date.now() && !entry.pending) refresh(key, entry, compute);
        return entry.value;
      }
      if (entry && entry.pending) return entry.pending;
      entry = { value: undefined, expires: 0, pending: null, gen: 0 };
      map.set(key, entry);
      while (map.size > maxEntries) map.delete(map.keys().next().value);
      return refresh(key, entry, compute);
    },
    clear() {
      map.clear();
    },
    /** Все значения устарели: следующий запрос получает прошлое значение и запускает пересборку в фоне. */
    invalidate() {
      for (const entry of map.values()) {
        entry.gen += 1;
        entry.expires = 0;
      }
    },
  };
  registry.add(cache);
  return cache;
}

/**
 * Blocking TTL cache with single-flight per key.
 * Unlike SWR, callers wait for a fresh value after TTL; concurrent misses
 * share one Promise. clear/delete invalidate results already being computed.
 */
function createSingleFlightTtlCache({ ttlMs = 30000, maxEntries = 50 } = {}) {
  const map = new Map();

  function evictReadyEntries() {
    while (map.size > maxEntries) {
      const candidate = [...map.entries()].find(([, entry]) => !entry.pending);
      if (!candidate) return;
      map.delete(candidate[0]);
    }
  }

  const cache = {
    peek(key) {
      const entry = map.get(key);
      if (!entry || !entry.hasValue || entry.expires <= Date.now()) {
        return { hit: false, value: undefined };
      }
      return { hit: true, value: entry.value };
    },
    async getOrCompute(key, compute, options = {}) {
      let entry = map.get(key);
      if (entry?.pending) return entry.pending;
      if (!options.force && entry?.hasValue && entry.expires > Date.now()) return entry.value;
      if (!entry) {
        entry = {
          hasValue: false,
          value: undefined,
          expires: 0,
          pending: null,
          gen: 0,
        };
        map.set(key, entry);
      }
      const generation = entry.gen;
      const shouldCache = typeof options.shouldCache === 'function'
        ? options.shouldCache
        : () => true;
      const valueTtlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : ttlMs;
      const pending = Promise.resolve()
        .then(compute)
        .then((value) => {
          if (map.get(key) === entry && entry.gen === generation && shouldCache(value)) {
            entry.value = value;
            entry.hasValue = true;
            entry.expires = Date.now() + Math.max(0, valueTtlMs);
          }
          return value;
        })
        .finally(() => {
          if (map.get(key) === entry && entry.pending === pending) {
            entry.pending = null;
            if (!entry.hasValue) map.delete(key);
          }
          evictReadyEntries();
        });
      entry.pending = pending;
      evictReadyEntries();
      return pending;
    },
    delete(key) {
      const entry = map.get(key);
      if (entry) entry.gen += 1;
      map.delete(key);
    },
    clear() {
      for (const entry of map.values()) entry.gen += 1;
      map.clear();
    },
    get size() {
      return map.size;
    },
  };
  return cache;
}

/** После правок данных: без ожидания пересчёта у посетителей (прошлый ответ — до конца фоновой пересборки). */
function clearAllSwrCaches() {
  for (const cache of registry) cache.invalidate();
}

module.exports = { createSwrCache, createSingleFlightTtlCache, clearAllSwrCaches };
