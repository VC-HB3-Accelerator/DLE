<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <section class="broadcast-email-preview" aria-live="polite">
    <div class="broadcast-email-preview__head">
      <h2 class="broadcast-email-preview__title">{{ t('contacts.broadcast.preview.title') }}</h2>
      <p class="broadcast-email-preview__hint">{{ t('contacts.broadcast.preview.hint') }}</p>
    </div>

    <p v-if="!hasBody" class="broadcast-email-preview__empty">
      {{ t('contacts.broadcast.preview.empty') }}
    </p>

    <template v-else>
      <div v-if="displaySubject" class="broadcast-email-preview__subject">
        <span class="broadcast-email-preview__subject-label">{{ t('contacts.broadcast.preview.subjectLabel') }}</span>
        <span>{{ displaySubject }}</span>
      </div>

      <p class="broadcast-email-preview__fingerprint-note">
        {{ t('contacts.broadcast.preview.fingerprintNote') }}
      </p>

      <div v-if="loading" class="broadcast-email-preview__loading">
        {{ t('contacts.broadcast.preview.loading') }}
      </div>
      <p v-else-if="error" class="broadcast-email-preview__error">{{ error }}</p>
      <iframe
        v-else-if="html"
        class="broadcast-email-preview__frame"
        title="email-preview"
        sandbox=""
        :srcdoc="html"
      />
    </template>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import messagesService from '@/services/messagesService.js';

const props = defineProps({
  subject: { type: String, default: '' },
  greeting: { type: String, default: '' },
  message: { type: String, default: '' },
  signature: { type: String, default: '' },
  legalFooter: { type: String, default: '' }
});

const { t } = useI18n();

const html = ref('');
const displaySubject = ref('');
const loading = ref(false);
const error = ref('');
let timer = null;
let reqSeq = 0;

const hasBody = computed(() => String(props.message || '').trim().length > 0);

async function refreshPreview() {
  if (!hasBody.value) {
    html.value = '';
    displaySubject.value = '';
    error.value = '';
    loading.value = false;
    return;
  }

  const seq = ++reqSeq;
  loading.value = true;
  error.value = '';
  try {
    const data = await messagesService.previewBroadcastHtml({
      subject: props.subject,
      greeting: props.greeting,
      message: props.message,
      signature: props.signature,
      legalFooter: props.legalFooter
    });
    if (seq !== reqSeq) return;
    html.value = String(data?.html || '');
    displaySubject.value = String(data?.subject || props.subject || '').trim();
  } catch (e) {
    if (seq !== reqSeq) return;
    html.value = '';
    error.value = e?.response?.data?.error || e?.message || t('contacts.broadcast.preview.error');
  } finally {
    if (seq === reqSeq) loading.value = false;
  }
}

function scheduleRefresh() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    refreshPreview();
  }, 350);
}

watch(
  () => [props.subject, props.greeting, props.message, props.signature, props.legalFooter],
  () => scheduleRefresh(),
  { immediate: true }
);

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
  reqSeq += 1;
});
</script>

<style scoped>
.broadcast-email-preview {
  margin-top: 1rem;
  padding: 1rem;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 8px;
  background: var(--el-fill-color-blank, #fff);
}

.broadcast-email-preview__title {
  margin: 0 0 0.25rem;
  font-size: 1.05rem;
  font-weight: 600;
}

.broadcast-email-preview__hint,
.broadcast-email-preview__fingerprint-note,
.broadcast-email-preview__empty,
.broadcast-email-preview__loading,
.broadcast-email-preview__error {
  margin: 0 0 0.75rem;
  font-size: 0.85rem;
  color: var(--el-text-color-secondary, #6b7280);
}

.broadcast-email-preview__error {
  color: var(--el-color-danger, #dc2626);
}

.broadcast-email-preview__subject {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.5rem;
  margin: 0 0 0.75rem;
  font-size: 0.95rem;
}

.broadcast-email-preview__subject-label {
  color: var(--el-text-color-secondary, #6b7280);
}

.broadcast-email-preview__frame {
  display: block;
  width: 100%;
  min-height: 420px;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 6px;
  background: #f3f4f6;
}
</style>
