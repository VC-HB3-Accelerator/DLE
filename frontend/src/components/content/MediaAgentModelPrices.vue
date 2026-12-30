<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <section class="prices">
    <h3>{{ t('content.media.agent.pricesTitle') }}</h3>
    <p class="prices__lead">{{ t('content.media.agent.pricesLead') }}</p>
    <p v-if="error" class="prices__err">{{ error }}</p>
    <p v-if="loaded && !rows.length" class="prices__muted">{{ t('content.media.agent.pricesEmpty') }}</p>
    <form v-if="rows.length" @submit.prevent="save">
      <table class="prices__table">
        <thead>
          <tr>
            <th>{{ t('content.media.agent.pricesModel') }}</th>
            <th>{{ t('content.media.agent.pricesInput') }}</th>
            <th>{{ t('content.media.agent.pricesOutput') }}</th>
            <th>{{ t('content.media.agent.pricesCached') }}</th>
            <th>{{ t('content.media.agent.pricesCurrency') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="`${row.provider}:${row.model}`">
            <td>
              <span class="prices__model">{{ row.model }}</span>
              <small>{{ row.provider_title }}</small>
            </td>
            <td><input v-model="row.input_per_m" inputmode="decimal" placeholder="—"></td>
            <td><input v-model="row.output_per_m" inputmode="decimal" placeholder="—"></td>
            <td><input v-model="row.cached_per_m" inputmode="decimal" :placeholder="t('content.media.agent.pricesCachedSame')"></td>
            <td>
              <select v-model="row.currency">
                <option v-for="c in CURRENCIES" :key="c" :value="c">{{ c }}</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <div class="prices__bar">
        <button type="submit" class="prices__save" :disabled="saving">{{ t('content.media.agent.pricesSave') }}</button>
        <span v-if="savedAt" class="prices__muted">{{ t('content.media.agent.pricesSaved') }}</span>
      </div>
    </form>
  </section>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { fetchLeadModels, fetchModelPrices, saveModelPrices } from '@/services/mediaAgentService';

const emit = defineEmits(['saved']);
const { t } = useI18n();

const CURRENCIES = ['RUB', 'USD', 'CNY'];
const PROVIDER_TITLES = { qwencloud: 'Qwen', deepseek: 'DeepSeek', grok: 'Grok' };
const rows = ref([]);
const loaded = ref(false);
const error = ref('');
const saving = ref(false);
const savedAt = ref(0);

function failText(e) {
  return e.response?.data?.error || e.message || t('content.media.agent.pricesError');
}

function asText(value) {
  return value === null || value === undefined ? '' : String(value);
}

function buildRows(models, prices) {
  const byKey = new Map(prices.map((p) => [`${p.provider}:${p.model}`, p]));
  const list = models.map((m) => ({ provider: m.provider, model: m.model, provider_title: m.provider_title }));
  for (const p of prices) {
    if (!list.some((row) => row.provider === p.provider && row.model === p.model)) {
      list.push({ provider: p.provider, model: p.model, provider_title: PROVIDER_TITLES[p.provider] || p.provider });
    }
  }
  return list.map((row) => {
    const price = byKey.get(`${row.provider}:${row.model}`);
    return {
      ...row,
      input_per_m: asText(price?.input_per_m),
      output_per_m: asText(price?.output_per_m),
      cached_per_m: asText(price?.cached_per_m),
      currency: price?.currency || 'RUB',
    };
  });
}

async function load() {
  error.value = '';
  try {
    const [models, prices] = await Promise.all([fetchLeadModels(), fetchModelPrices()]);
    rows.value = buildRows(models, prices);
    loaded.value = true;
  } catch (e) {
    error.value = failText(e);
  }
}

async function save() {
  saving.value = true;
  error.value = '';
  try {
    const prices = await saveModelPrices(rows.value.map((row) => ({
      provider: row.provider,
      model: row.model,
      input_per_m: row.input_per_m.trim(),
      output_per_m: row.output_per_m.trim(),
      cached_per_m: row.cached_per_m.trim(),
      currency: row.currency,
    })));
    savedAt.value = Date.now();
    emit('saved', prices);
  } catch (e) {
    error.value = failText(e);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.prices {
  margin-top: 24px;
  max-width: 860px;
}

.prices h3 {
  margin: 0;
  font-size: 1.15rem;
  color: #111827;
}

.prices__lead,
.prices__muted {
  margin: 6px 0 0;
  color: #6b7280;
  font-size: 0.9rem;
}

.prices__err {
  color: #b42318;
}

.prices__table {
  width: 100%;
  margin-top: 14px;
  border-collapse: collapse;
  font-size: 0.88rem;
}

.prices__table th {
  text-align: left;
  font-weight: 600;
  color: #4b5563;
  padding: 6px 8px;
  border-bottom: 1px solid #e5e7eb;
}

.prices__table td {
  padding: 6px 8px;
  border-bottom: 1px solid #f3f4f6;
  vertical-align: middle;
}

.prices__table td small {
  display: block;
  color: #9ca3af;
}

.prices__model {
  font-weight: 500;
  color: #111827;
}

.prices__table input,
.prices__table select {
  width: 100%;
  max-width: 120px;
  box-sizing: border-box;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 5px 8px;
  font: inherit;
}

.prices__bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
}

.prices__save {
  border: 0;
  background: #111827;
  color: #fff;
  border-radius: 999px;
  padding: 8px 18px;
  font: inherit;
  cursor: pointer;
}

.prices__save:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
