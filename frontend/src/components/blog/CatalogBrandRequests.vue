<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Бренды на проверке: авторы выбрали «Другой бренд» и указали своё название.
  «Добавить» — бренд попадает в справочник раздела, объявления переводятся на него.
-->
<template>
  <section class="brand-requests">
    <div class="brand-requests__header">
      <h3>{{ t('blog.feedSettings.brandRequests.title') }}</h3>
      <button type="button" class="btn btn-outline btn-sm" :disabled="loading || busyKey !== ''" @click="load">
        {{ t('blog.feedSettings.brandRequests.refresh') }}
      </button>
    </div>
    <p class="brand-requests__intro">{{ t('blog.feedSettings.brandRequests.intro') }}</p>

    <p v-if="error" class="brand-requests__error">{{ error }}</p>
    <p v-if="message" class="brand-requests__ok">{{ message }}</p>
    <p v-if="loading" class="brand-requests__muted">{{ t('common.loading') }}</p>
    <p v-else-if="!requests.length" class="brand-requests__muted">
      {{ t('blog.feedSettings.brandRequests.empty') }}
    </p>

    <ul v-else class="brand-requests__list">
      <li v-for="req in requests" :key="rowKey(req)" class="brand-requests__row">
        <div class="brand-requests__info">
          <span class="brand-requests__brand">{{ req.brand }}</span>
          <span class="brand-requests__meta">
            {{ req.section_label }} · {{ t('blog.feedSettings.brandRequests.pages', { n: req.pages }) }}
          </span>
        </div>
        <div class="brand-requests__actions">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="busyKey !== ''"
            @click="approve(req)"
          >
            {{ t('blog.feedSettings.brandRequests.approve') }}
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="busyKey !== ''"
            @click="reject(req)"
          >
            {{ t('blog.feedSettings.brandRequests.reject') }}
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  approveBrandRequest,
  fetchBrandRequests,
  rejectBrandRequest,
} from '@/services/catalogFiltersService';

const emit = defineEmits(['approved']);

const { t } = useI18n();
const requests = ref([]);
const loading = ref(false);
const busyKey = ref('');
const error = ref('');
const message = ref('');

function rowKey(req) {
  return `${req.section_id}::${String(req.brand || '').toLowerCase()}`;
}

function errorText(e) {
  return e?.response?.data?.error || e?.message || t('blog.feedSettings.brandRequests.error');
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await fetchBrandRequests();
    requests.value = Array.isArray(data?.requests) ? data.requests : [];
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loading.value = false;
  }
}

async function approve(req) {
  busyKey.value = rowKey(req);
  error.value = '';
  message.value = '';
  try {
    const data = await approveBrandRequest({ section_id: req.section_id, brand: req.brand });
    message.value = t('blog.feedSettings.brandRequests.approved', { brand: data.brand, n: data.pages });
    emit('approved');
    await load();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busyKey.value = '';
  }
}

async function reject(req) {
  if (!confirm(t('blog.feedSettings.brandRequests.confirmReject', { brand: req.brand }))) return;
  busyKey.value = rowKey(req);
  error.value = '';
  message.value = '';
  try {
    await rejectBrandRequest({ section_id: req.section_id, brand: req.brand });
    message.value = t('blog.feedSettings.brandRequests.rejected', { brand: req.brand });
    await load();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busyKey.value = '';
  }
}

onMounted(load);
</script>

<style scoped>
.brand-requests { margin-bottom: 28px; }
.brand-requests__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.brand-requests__header h3 { margin: 0; font-size: 1.1rem; color: var(--color-dark); }
.brand-requests__intro,
.brand-requests__muted {
  margin: 0 0 14px;
  color: var(--color-grey-dark);
  font-size: var(--font-size-sm);
}
.brand-requests__error { color: var(--color-danger, #b91c1c); }
.brand-requests__ok { color: var(--color-success, #15803d); font-size: var(--font-size-sm); }
.brand-requests__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 720px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.brand-requests__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--color-border, #e5e7eb);
  border-radius: 12px;
  background: #fff;
}
.brand-requests__info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.brand-requests__brand { font-weight: 600; color: var(--color-dark); word-break: break-word; }
.brand-requests__meta { font-size: var(--font-size-sm); color: var(--color-grey-dark); }
.brand-requests__actions { display: flex; gap: 8px; flex-shrink: 0; }

@media (max-width: 560px) {
  .brand-requests__row { flex-direction: column; align-items: stretch; }
  .brand-requests__actions { justify-content: flex-end; }
}
</style>
