<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Ключ публикации новостей: выпуск один раз, дальше только маска и отзыв.
-->
<template>
  <AdminPageShell
    :title="t('settings.security.integrations.publishCardTitle')"
    :show-close="true"
    fallback="/settings/security/integrations"
    variant="panel"
  >
    <p class="publish-intro">{{ t('settings.security.integrations.publishIntro') }}</p>
    <p v-if="notice" class="publish-notice" :class="{ 'is-error': noticeError }">{{ notice }}</p>
    <p v-if="loading" class="publish-muted">{{ t('common.loading') }}</p>
    <p v-else-if="loadError" class="publish-notice is-error">
      {{ t('settings.security.integrations.publishLoadError') }}
    </p>

    <div v-else class="publish-form">
      <p class="publish-status">
        {{ filled ? t('settings.security.integrations.publishSaved', { mask }) : t('settings.security.integrations.publishNotSet') }}
      </p>

      <div v-if="freshToken" class="publish-secret">
        <p class="publish-muted">{{ t('settings.security.integrations.publishOnce') }}</p>
        <code class="publish-token">{{ freshToken }}</code>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="issue">
          {{ filled ? t('settings.security.integrations.publishRotate') : t('settings.security.integrations.publishIssue') }}
        </button>
        <button v-if="filled" type="button" class="btn btn-danger" :disabled="busy" @click="revoke">
          {{ t('settings.security.integrations.publishRevoke') }}
        </button>
      </div>
    </div>
  </AdminPageShell>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import sitePublishTokenService from '@/services/sitePublishTokenService';

const { t } = useI18n();
const loading = ref(true);
const loadError = ref(false);
const busy = ref(false);
const filled = ref(false);
const mask = ref('');
const freshToken = ref('');
const notice = ref('');
const noticeError = ref(false);

function setNotice(text, isError = false) {
  notice.value = text;
  noticeError.value = isError;
}

async function load() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await sitePublishTokenService.read();
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
  } catch (e) {
    console.error('[SitePublishToken] load', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function issue() {
  busy.value = true;
  try {
    const data = await sitePublishTokenService.issue();
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
    freshToken.value = data.token || '';
    setNotice(t('settings.security.integrations.publishIssued'));
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    busy.value = false;
  }
}

async function revoke() {
  busy.value = true;
  try {
    const data = await sitePublishTokenService.revoke();
    filled.value = Boolean(data.filled);
    mask.value = data.mask || '';
    freshToken.value = '';
    setNotice(t('settings.security.integrations.publishRevoked'));
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.publish-intro,
.publish-muted,
.publish-status {
  margin: 0 0 12px;
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}

.publish-notice {
  margin: 0 0 12px;
  color: var(--color-text, #111827);
}

.publish-notice.is-error {
  color: #b91c1c;
}

.publish-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.publish-secret {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.publish-token {
  display: block;
  padding: 10px 12px;
  border: 1px solid var(--color-border, #e5e7eb);
  border-radius: 8px;
  word-break: break-all;
  font-size: 0.9rem;
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
</style>
