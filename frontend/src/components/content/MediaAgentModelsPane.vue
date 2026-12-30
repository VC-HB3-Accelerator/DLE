<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <div class="models-pane">
    <header class="models-pane__head">
      <h2>{{ t('content.media.agent.connectors') }}</h2>
      <p>
        {{ t('content.media.agent.modelsLead') }}
        <router-link to="/settings/ai/qwencloud">{{ t('content.media.agent.modelsKeysLink') }}</router-link>
      </p>
    </header>

    <p v-if="error" class="models-pane__err">{{ error }}</p>
    <p v-else-if="loading" class="models-pane__muted">{{ t('content.media.agent.modelsLoading') }}</p>

    <template v-else-if="caps">
      <h3>{{ t('content.media.agent.modelsProviders') }}</h3>
      <p v-if="!providers.length" class="models-pane__muted">{{ t('content.media.agent.modelsNoProviders') }}</p>
      <ul class="models-list">
        <li v-for="p in providers" :key="p.id" class="models-list__item">
          <span class="models-list__dot" :class="{ 'is-on': p.configured }" />
          <strong>{{ providerTitle(p.id) }}</strong>
          <span class="models-pane__muted">
            {{ p.configured ? t('content.media.agent.modelsConfigured') : t('content.media.agent.modelsNotConfigured') }}<template v-if="p.selected_model"> · {{ p.selected_model }}</template><template v-if="p.models_count"> · {{ t('content.media.agent.modelsCount', { n: p.models_count }) }}</template>
          </span>
        </li>
      </ul>

      <h3>{{ t('content.media.agent.modelsRolesTitle') }}</h3>
      <ul class="models-list">
        <li v-for="r in roles" :key="r.id" class="models-list__item">
          <span class="models-list__dot" :class="{ 'is-on': r.ok }" />
          <strong>{{ roleTitle(r.id) }}</strong>
          <span v-if="r.ok" class="models-pane__muted">
            {{ providerTitle(r.provider) }} · {{ r.model }}<template v-if="r.quota?.limit"> · {{ t('content.media.agent.modelsQuota', { left: r.quota.remaining, limit: r.quota.limit }) }}</template>
          </span>
          <span v-else class="models-pane__err">{{ r.error || t('content.media.agent.modelsRoleOff') }}</span>
        </li>
      </ul>
    </template>

    <MediaAgentModelPrices @saved="(prices) => emit('prices-saved', prices)" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import MediaAgentModelPrices from '@/components/content/MediaAgentModelPrices.vue';
import { fetchOrchCapabilities } from '@/services/mediaAgentService';

const emit = defineEmits(['prices-saved']);
const { t, te } = useI18n();

const PROVIDERS = { qwencloud: 'Qwen Cloud', deepseek: 'DeepSeek', grok: 'Grok', openai: 'OpenAI', ollama: 'Ollama' };

const caps = ref(null);
const loading = ref(true);
const error = ref('');

const providers = computed(() => Object.entries(caps.value?.providers || {}).map(([id, p]) => ({ id, ...p })));
const roles = computed(() => Object.entries(caps.value?.routing?.roles || {}).map(([id, r]) => ({ id, ...r })));

function providerTitle(id) {
  return PROVIDERS[id] || id || '—';
}

function roleTitle(id) {
  const key = `content.media.agent.modelsRoles.${id}`;
  return te(key) ? t(key) : id;
}

onMounted(async () => {
  try {
    caps.value = await fetchOrchCapabilities();
  } catch (e) {
    error.value = e.response?.data?.error || e.message || t('content.media.agent.modelsFailed');
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.models-pane {
  padding: 28px 36px 48px;
  max-width: 900px;
}

.models-pane__head h2 {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 700;
  color: #111827;
}

.models-pane__head p,
.models-pane__muted {
  margin: 6px 0 0;
  color: #6b7280;
}

.models-pane h3 {
  margin: 22px 0 8px;
  font-size: 1rem;
  color: #111827;
}

.models-pane__err {
  color: #b42318;
}

.models-list {
  margin: 0 0 8px;
  padding: 0;
  list-style: none;
}

.models-list__item {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid #f1f3f5;
}

.models-list__item .models-pane__muted {
  margin: 0;
}

.models-list__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #d1d5db;
  align-self: center;
}

.models-list__dot.is-on {
  background: #16a34a;
}
</style>
