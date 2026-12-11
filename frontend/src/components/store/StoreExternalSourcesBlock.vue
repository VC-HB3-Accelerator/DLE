<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Блок «Внешние магазины» на /content/store/settings (TZ_STORE_EXTERNAL_SOURCES, этап 1).
-->
<template>
  <section class="ext-sources">
    <h2>{{ t('store.externalSources.title') }}</h2>
    <p class="ext-sources__muted">{{ t('store.externalSources.hint') }}</p>

    <form class="ext-sources__add" @submit.prevent="onAdd">
      <label class="ext-sources__field">
        <span>{{ t('store.externalSources.urlLabel') }}</span>
        <input v-model.trim="draft.base_url" type="url" placeholder="https://hb3-accelerator.com" required>
      </label>
      <label class="ext-sources__field">
        <span>{{ t('store.externalSources.labelLabel') }}</span>
        <input v-model.trim="draft.label" type="text" maxlength="120">
      </label>
      <button type="submit" class="btn btn-primary" :disabled="adding || !draft.base_url">
        {{ adding ? t('store.common.saving') : t('store.externalSources.add') }}
      </button>
    </form>

    <p v-if="msg" class="ext-sources__msg" :class="{ 'ext-sources__error': isError }">{{ msg }}</p>
    <p v-if="loadError" class="ext-sources__error">{{ loadError }}</p>
    <p v-else-if="loading" class="ext-sources__muted">{{ t('store.common.loading') }}</p>
    <p v-else-if="!sources.length" class="ext-sources__muted">{{ t('store.externalSources.empty') }}</p>

    <ul v-else class="ext-sources__list">
      <li v-for="s in sources" :key="s.id" class="ext-sources__item">
        <div class="ext-sources__head">
          <div class="ext-sources__title">
            <strong>{{ s.label || s.base_url }}</strong>
            <span class="ext-sources__muted">{{ s.base_url }}</span>
          </div>
          <label class="ext-sources__toggle">
            <input
              type="checkbox"
              :checked="s.enabled"
              :disabled="busy[s.id]"
              @change="onToggleEnabled(s, $event.target.checked)"
            >
            <span>{{ s.enabled ? t('store.externalSources.enabled') : t('store.externalSources.disabled') }}</span>
          </label>
        </div>

        <p class="ext-sources__muted">
          {{ t('store.externalSources.lastSync') }}: {{ formatDate(s.last_synced_at) }}
          · {{ t('store.externalSources.count', { n: s.available_products.length }) }}
        </p>
        <p v-if="s.last_error" class="ext-sources__error">
          {{ t('store.externalSources.lastError') }}: {{ s.last_error }}
        </p>

        <label class="ext-sources__field">
          <span>{{ t('store.externalSources.mode') }}</span>
          <select :value="s.selection_mode" :disabled="busy[s.id]" @change="onModeChange(s, $event.target.value)">
            <option value="all">{{ t('store.externalSources.modeAll') }}</option>
            <option value="selected">{{ t('store.externalSources.modeSelected') }}</option>
          </select>
        </label>

        <template v-if="s.selection_mode === 'selected'">
          <p v-if="!s.available_products.length" class="ext-sources__muted">
            {{ t('store.externalSources.noProducts') }}
          </p>
          <ul v-else class="ext-sources__products">
            <li v-for="p in s.available_products" :key="p.id">
              <label>
                <input
                  type="checkbox"
                  :checked="isPicked(s, p.id)"
                  :disabled="busy[s.id]"
                  @change="togglePick(s, p.id, $event.target.checked)"
                >
                <span>{{ p.title }}</span>
                <span class="ext-sources__muted">{{ formatPrice(p) }}</span>
              </label>
            </li>
          </ul>
          <div v-if="s.available_products.length" class="ext-sources__actions">
            <button type="button" class="btn btn-secondary" :disabled="busy[s.id]" @click="onSaveSelection(s)">
              {{ t('store.externalSources.saveSelection') }}
            </button>
          </div>
        </template>

        <div class="ext-sources__actions">
          <button type="button" class="btn btn-secondary" :disabled="busy[s.id]" @click="onSync(s)">
            {{ t('store.externalSources.sync') }}
          </button>
          <button type="button" class="btn btn-secondary ext-sources__danger" :disabled="busy[s.id]" @click="onDelete(s)">
            {{ t('store.externalSources.remove') }}
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import {
  createStoreExternalSource,
  deleteStoreExternalSource,
  fetchStoreExternalSources,
  syncStoreExternalSource,
  updateStoreExternalSource,
} from '../../services/storeService';

const { t } = useI18n();

const sources = ref([]);
const loading = ref(false);
const loadError = ref('');
const adding = ref(false);
const msg = ref('');
const isError = ref(false);
const draft = reactive({ base_url: '', label: '' });
/** Флаги занятости по id источника: блокируем кнопки на время запроса */
const busy = reactive({});
/** Черновик выбора карточек: { [sourceId]: [productId, ...] } */
const picked = reactive({});

function errorText(e, fallbackKey) {
  return e?.response?.data?.error || e?.message || t(fallbackKey);
}

function setMsg(text, error = false) {
  msg.value = text;
  isError.value = error;
}

function replaceSource(next) {
  const idx = sources.value.findIndex((s) => s.id === next.id);
  if (idx >= 0) sources.value.splice(idx, 1, next);
  else sources.value.push(next);
  picked[next.id] = [...(next.selected_product_ids || [])];
}

async function withBusy(id, fn) {
  busy[id] = true;
  try {
    return await fn();
  } finally {
    busy[id] = false;
  }
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const list = await fetchStoreExternalSources();
    sources.value = Array.isArray(list) ? list : [];
    for (const s of sources.value) {
      picked[s.id] = [...(s.selected_product_ids || [])];
    }
  } catch (e) {
    loadError.value = errorText(e, 'store.common.loadError');
  } finally {
    loading.value = false;
  }
}

async function onAdd() {
  adding.value = true;
  setMsg('');
  try {
    const s = await createStoreExternalSource({ base_url: draft.base_url, label: draft.label });
    replaceSource(s);
    draft.base_url = '';
    draft.label = '';
    if (s.last_error) {
      setMsg(t('store.externalSources.addedWithError', { error: s.last_error }), true);
    } else {
      setMsg(t('store.externalSources.added', { n: s.available_products.length }));
    }
  } catch (e) {
    setMsg(errorText(e, 'store.common.saveError'), true);
  } finally {
    adding.value = false;
  }
}

async function onToggleEnabled(s, enabled) {
  setMsg('');
  try {
    const next = await withBusy(s.id, () => updateStoreExternalSource(s.id, { enabled }));
    replaceSource(next);
    setMsg(t('store.externalSources.saved'));
  } catch (e) {
    setMsg(errorText(e, 'store.common.saveError'), true);
    await load();
  }
}

async function onModeChange(s, mode) {
  setMsg('');
  try {
    const next = await withBusy(s.id, () => updateStoreExternalSource(s.id, { selection_mode: mode }));
    replaceSource(next);
    setMsg(t('store.externalSources.saved'));
  } catch (e) {
    setMsg(errorText(e, 'store.common.saveError'), true);
    await load();
  }
}

function isPicked(s, productId) {
  return (picked[s.id] || []).includes(productId);
}

function togglePick(s, productId, checked) {
  const list = picked[s.id] || [];
  picked[s.id] = checked
    ? [...new Set([...list, productId])]
    : list.filter((id) => id !== productId);
}

async function onSaveSelection(s) {
  setMsg('');
  try {
    const next = await withBusy(s.id, () => updateStoreExternalSource(s.id, {
      selected_product_ids: picked[s.id] || [],
    }));
    replaceSource(next);
    setMsg(t('store.externalSources.selectionSaved'));
  } catch (e) {
    setMsg(errorText(e, 'store.common.saveError'), true);
  }
}

async function onSync(s) {
  setMsg('');
  try {
    const next = await withBusy(s.id, () => syncStoreExternalSource(s.id));
    replaceSource(next);
    setMsg(t('store.externalSources.synced'));
  } catch (e) {
    setMsg(errorText(e, 'store.common.loadError'), true);
    await load();
  }
}

async function onDelete(s) {
  if (!window.confirm(t('store.externalSources.deleteConfirm'))) return;
  setMsg('');
  try {
    await withBusy(s.id, () => deleteStoreExternalSource(s.id));
    sources.value = sources.value.filter((x) => x.id !== s.id);
    delete picked[s.id];
    setMsg(t('store.externalSources.deleted'));
  } catch (e) {
    setMsg(errorText(e, 'store.common.saveError'), true);
  }
}

function formatDate(value) {
  if (!value) return t('store.externalSources.never');
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? t('store.externalSources.never') : d.toLocaleString();
}

function formatPrice(p) {
  try {
    return `${ethers.formatUnits(String(p.price_units || '0'), Number(p.pay_token_decimals || 0))} ${p.pay_token_symbol || ''}`.trim();
  } catch {
    return `${p.price_units || '0'} ${p.pay_token_symbol || ''}`.trim();
  }
}

onMounted(load);
</script>

<style scoped>
.ext-sources {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin-top: 2rem;
  padding-top: 1.25rem;
  border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
}
.ext-sources h2 {
  margin: 0;
  font-size: 1.1rem;
}
.ext-sources__add {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: flex-end;
}
.ext-sources__field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.85rem;
  flex: 1 1 200px;
  min-width: 0;
}
.ext-sources__field input,
.ext-sources__field select {
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 8px;
  padding: 0.5rem 0.65rem;
  background: transparent;
  color: inherit;
  font: inherit;
}
.ext-sources__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.ext-sources__item {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.85rem 1rem;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  border-radius: 10px;
}
.ext-sources__head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
  flex-wrap: wrap;
}
.ext-sources__title {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
  word-break: break-all;
}
.ext-sources__toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.85rem;
}
.ext-sources__products {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.9rem;
}
.ext-sources__products label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.ext-sources__actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.ext-sources__muted {
  margin: 0;
  font-size: 0.85rem;
  opacity: 0.75;
}
.ext-sources__msg {
  margin: 0;
  font-size: 0.9rem;
}
.ext-sources__error {
  margin: 0;
  color: #b42318;
  font-size: 0.85rem;
}
.ext-sources__danger {
  color: #b42318;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  border: 0;
  cursor: pointer;
  border-radius: 8px;
  padding: 0.45rem 0.85rem;
  font: inherit;
}
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-primary { background: var(--color-primary, #1a5fff); color: #fff; }
.btn-secondary {
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: inherit;
}
</style>
