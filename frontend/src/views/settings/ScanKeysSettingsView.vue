<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Ключ скана блокчейна: запись без показа сохранённого секрета.
-->
<template>
  <AdminPageShell
    :title="t('settings.security.integrations.scanCardTitle')"
    :show-close="true"
    fallback="/settings/security/integrations"
    variant="panel"
  >
    <p class="scan-intro">{{ t('settings.security.integrations.scanIntro') }}</p>
    <p v-if="notice" class="scan-notice" :class="{ 'is-error': noticeError }">{{ notice }}</p>
    <p v-if="loading" class="scan-muted">{{ t('common.loading') }}</p>
    <p v-else-if="loadError" class="scan-notice is-error">{{ t('settings.security.integrations.scanLoadError') }}</p>

    <form v-else class="scan-form" @submit.prevent="save">
      <div class="form-group">
        <label class="form-label" for="scan-api-key">{{ t('settings.security.integrations.scanKeyLabel') }}</label>
        <input
          id="scan-api-key"
          v-model="apiKey"
          class="form-control"
          type="password"
          autocomplete="new-password"
          maxlength="200"
          :placeholder="placeholder"
        />
        <small class="scan-muted">{{ t('settings.security.integrations.scanKeyHint') }}</small>
      </div>

      <p class="scan-status">
        {{ filled ? t('settings.security.integrations.scanSaved', { mask }) : t('settings.security.integrations.scanNotSet') }}
      </p>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" :disabled="busy">{{ t('common.save') }}</button>
        <button type="button" class="btn btn-ghost" :disabled="busy || testing" @click="runTest">
          {{ t(testing ? 'settings.security.integrations.testing' : 'settings.security.integrations.test') }}
        </button>
        <button v-if="filled" type="button" class="btn btn-danger" :disabled="busy" @click="clearKey">
          {{ t('settings.security.integrations.clearValue') }}
        </button>
      </div>
    </form>
  </AdminPageShell>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import scanKeysService from '@/services/scanKeysService';

const { t } = useI18n();
const loading = ref(true);
const loadError = ref(false);
const busy = ref(false);
const testing = ref(false);
const filled = ref(false);
const mask = ref('');
const apiKey = ref('');
const notice = ref('');
const noticeError = ref(false);

const placeholder = computed(() =>
  filled.value ? t('settings.security.integrations.savedSecret', { mask: mask.value }) : ''
);

function setNotice(text, isError = false) {
  notice.value = text;
  noticeError.value = isError;
}

async function load() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await scanKeysService.read();
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
  } catch (e) {
    console.error('[ScanKeys] load', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function save() {
  busy.value = true;
  try {
    const data = await scanKeysService.save({ apiKey: apiKey.value });
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
    apiKey.value = '';
    setNotice(t('settings.security.integrations.saved'));
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    busy.value = false;
  }
}

async function runTest() {
  testing.value = true;
  try {
    const data = await scanKeysService.test({ apiKey: apiKey.value });
    setNotice(data.message || '', !data.ok);
  } catch (e) {
    setNotice(e?.response?.data?.message || e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    testing.value = false;
  }
}

async function clearKey() {
  busy.value = true;
  try {
    const data = await scanKeysService.save({ clear: true });
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
    apiKey.value = '';
    setNotice(t('settings.security.integrations.scanCleared'));
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.scan-intro,
.scan-muted,
.scan-status {
  margin: 0 0 12px;
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}

.scan-notice {
  margin: 0 0 12px;
  color: var(--color-text, #111827);
}

.scan-notice.is-error {
  color: #b91c1c;
}

.scan-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
</style>
