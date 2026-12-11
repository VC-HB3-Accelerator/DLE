import { computed, ref, watch } from 'vue';
import { getFromStorage, setToStorage, removeFromStorage } from '@/utils/storage.js';
import {
  CONTACT_TABLE_COLUMNS_PREFERENCE_KEY,
  getPreference,
  setPreference
} from '@/services/userPreferencesService.js';

export const CONTACT_TABLE_COLUMNS = [
  { key: 'id', labelKey: 'contacts.id', defaultVisible: true },
  { key: 'type', labelKey: 'contacts.type', defaultVisible: true },
  { key: 'name', labelKey: 'contacts.name', defaultVisible: true },
  { key: 'email', labelKey: 'contacts.email', defaultVisible: true },
  { key: 'phone', labelKey: 'contacts.phone', defaultVisible: true },
  { key: 'telegram', labelKey: 'contacts.telegram', defaultVisible: true },
  { key: 'wallet', labelKey: 'contacts.wallet', defaultVisible: true },
  { key: 'date', labelKey: 'contacts.createdAt', defaultVisible: true },
  { key: 'eventAt', labelKey: 'contacts.crmCalendar.timeColumn', defaultVisible: true },
  { key: 'tags', labelKey: 'contacts.tags', defaultVisible: false },
  { key: 'blocked', labelKey: 'contacts.blocked', defaultVisible: false },
  { key: 'languages', labelKey: 'contacts.languages', defaultVisible: false },
  { key: 'lastMessageAt', labelKey: 'contacts.lastMessageAt', defaultVisible: false },
  { key: 'comment', labelKey: 'contacts.comment', defaultVisible: true },
  { key: 'link', labelKey: 'contacts.link', defaultVisible: false },
  { key: 'file', labelKey: 'contacts.file', defaultVisible: false },
  { key: 'importedBy', labelKey: 'contacts.importedBy', defaultVisible: false },
  { key: 'importedByRole', labelKey: 'contacts.importedByRole', defaultVisible: false },
  { key: 'ownerDomain', labelKey: 'contacts.ownerDomain', defaultVisible: false },
];

const CACHE_KEY = 'contact-table-visible-columns';

function getDefaultVisibleKeys() {
  return CONTACT_TABLE_COLUMNS
    .filter((column) => column.defaultVisible)
    .map((column) => column.key);
}

function normalizeKeys(raw) {
  if (!Array.isArray(raw)) return null;
  const allowed = new Set(CONTACT_TABLE_COLUMNS.map((column) => column.key));
  const filtered = [...new Set(raw.map((key) => String(key)).filter((key) => allowed.has(key)))];
  return filtered.length ? filtered : null;
}

function keysFromPreferenceValue(value) {
  if (Array.isArray(value)) return normalizeKeys(value);
  if (value && typeof value === 'object') return normalizeKeys(value.keys);
  return null;
}

function readCacheVisibleKeys() {
  return normalizeKeys(getFromStorage(CACHE_KEY, null)) || getDefaultVisibleKeys();
}

function writeCache(keys) {
  setToStorage(CACHE_KEY, keys);
}

// Один ref на приложение; кэш localStorage — быстрый старт до ответа API
const visibleColumnKeys = ref(readCacheVisibleKeys());
let persistEnabled = true;
let hydrated = false;
let hydratePromise = null;
let saveTimer = null;

function applyKeysLocally(keys) {
  const normalized = normalizeKeys(keys) || getDefaultVisibleKeys();
  persistEnabled = false;
  visibleColumnKeys.value = normalized;
  persistEnabled = true;
  writeCache(normalized);
  return normalized;
}

async function persistToServer(keys) {
  const normalized = normalizeKeys(keys);
  if (!normalized || !hydrated) return;
  try {
    await setPreference(
      CONTACT_TABLE_COLUMNS_PREFERENCE_KEY,
      { keys: normalized, version: 1 },
      { version: 1 }
    );
  } catch (error) {
    console.log('[useContactTableColumns] Не удалось сохранить колонки:', error?.message || error);
  }
}

function schedulePersistToServer(keys) {
  if (!hydrated) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistToServer(keys);
  }, 400);
}

function saveVisibleColumns(nextKeys) {
  if (!persistEnabled) return;
  const normalized = applyKeysLocally(
    Array.isArray(nextKeys) ? nextKeys : visibleColumnKeys.value
  );
  schedulePersistToServer(normalized);
}

function resetVisibleColumns() {
  const defaults = applyKeysLocally(getDefaultVisibleKeys());
  schedulePersistToServer(defaults);
}

function isColumnVisible(key) {
  return visibleColumnKeys.value.includes(key);
}

watch(
  visibleColumnKeys,
  (keys) => {
    if (!persistEnabled) return;
    if (!Array.isArray(keys) || !keys.length) {
      applyKeysLocally(['id']);
      schedulePersistToServer(['id']);
      return;
    }
    writeCache([...keys]);
    schedulePersistToServer([...keys]);
  },
  { deep: true }
);

/**
 * Загрузка с сервера (все устройства). Идемпотентно, можно вызывать из onMounted таблицы.
 */
export function hydrateContactTableColumns() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    let fromServer = null;
    try {
      const saved = await getPreference(CONTACT_TABLE_COLUMNS_PREFERENCE_KEY);
      fromServer = keysFromPreferenceValue(saved);
      if (fromServer) {
        applyKeysLocally(fromServer);
      }
    } catch (error) {
      console.log('[useContactTableColumns] Не удалось загрузить колонки:', error?.message || error);
    } finally {
      hydrated = true;
    }
    // Первый вход: залить текущий кэш/дефолт в БД (уже после hydrated)
    if (!fromServer) {
      await persistToServer(visibleColumnKeys.value);
    }
  })();
  return hydratePromise;
}

export function useContactTableColumns() {
  const visibleColumns = computed(() => (
    CONTACT_TABLE_COLUMNS.filter((column) => visibleColumnKeys.value.includes(column.key))
  ));

  const toggleableColumns = computed(() => CONTACT_TABLE_COLUMNS);

  const visibleColumnCount = computed(() => visibleColumnKeys.value.length);

  return {
    visibleColumnKeys,
    visibleColumns,
    toggleableColumns,
    visibleColumnCount,
    isColumnVisible,
    saveVisibleColumns,
    resetVisibleColumns,
    hydrateContactTableColumns,
    clearStoredColumns: () => removeFromStorage(CACHE_KEY)
  };
}
