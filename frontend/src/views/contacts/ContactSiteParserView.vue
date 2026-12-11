<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.

  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<template>
  <div class="parser-section">
    <el-alert type="info" :closable="false" show-icon class="parser-alert">
      <template #title>
        {{ t('contacts.parser.infoAlert') }}
      </template>
    </el-alert>

    <el-alert
      v-if="selectedContactIds.length"
      type="success"
      :closable="false"
      show-icon
      class="parser-alert"
    >
      <template #title>
        {{ t('contacts.parser.selectedInfo', { count: selectedContactIds.length }) }}
      </template>
    </el-alert>
    <el-alert
      v-else
      type="warning"
      :closable="false"
      show-icon
      class="parser-alert"
    >
      <template #title>
        {{ t('contacts.parser.noContacts') }}
      </template>
    </el-alert>

    <el-form v-loading="loading" class="parser-form" label-position="top" @submit.prevent>
      <el-form-item :label="t('contacts.parser.enabled')">
        <el-switch
          v-model="form.enabled"
          :active-text="t('contacts.parser.enabledOn')"
          :inactive-text="t('contacts.parser.enabledOff')"
        />
      </el-form-item>

      <el-form-item :label="t('contacts.parser.scheduleEnabled')">
        <el-switch v-model="form.schedule_enabled" />
      </el-form-item>

      <div class="settings-grid">
        <el-form-item :label="t('contacts.parser.intervalDays')">
          <el-input-number
            v-model="form.interval_days"
            :min="limits.intervalDaysMin"
            :max="limits.intervalDaysMax"
            :step="1"
          />
          <div class="field-hint">{{ t('contacts.parser.intervalHint') }}</div>
        </el-form-item>

        <el-form-item :label="t('contacts.parser.scheduleBatchSize')">
          <el-input-number
            v-model="form.schedule_batch_size"
            :min="limits.scheduleBatchSizeMin"
            :max="limits.scheduleBatchSizeMax"
            :step="1"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.jobConcurrency')">
          <el-input-number
            v-model="form.job_concurrency"
            :min="limits.jobConcurrencyMin"
            :max="limits.jobConcurrencyMax"
            :step="1"
          />
          <div class="field-hint">{{ t('contacts.parser.jobConcurrencyHint') }}</div>
        </el-form-item>

        <el-form-item :label="t('contacts.parser.aiConcurrency')">
          <el-input-number
            v-model="form.ai_concurrency"
            :min="limits.aiConcurrencyMin"
            :max="limits.aiConcurrencyMax"
            :step="1"
          />
          <div class="field-hint">{{ t('contacts.parser.aiConcurrencyHint') }}</div>
        </el-form-item>

        <el-form-item :label="t('contacts.parser.maxPages')">
          <el-input-number
            v-model="form.max_pages"
            :min="limits.maxPagesMin"
            :max="limits.maxPagesMax"
            :step="1"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.maxBlogPages')">
          <el-input-number
            v-model="form.max_blog_pages"
            :min="limits.maxBlogPagesMin"
            :max="limits.maxBlogPagesMax"
            :step="1"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.provider')">
          <el-select v-model="form.provider" style="width: 100%" @change="onProviderChange">
            <el-option
              v-for="item in providerOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>

        <el-form-item :label="t('contacts.parser.model')">
          <el-select
            v-model="form.model"
            filterable
            allow-create
            clearable
            default-first-option
            style="width: 100%"
            :placeholder="t('contacts.parser.modelPlaceholder')"
          >
            <el-option
              v-for="item in filteredModels"
              :key="`${item.provider}:${item.id}`"
              :label="`${item.id} (${item.provider})`"
              :value="item.id"
            />
          </el-select>
        </el-form-item>

        <el-form-item :label="t('contacts.parser.temperature')">
          <el-input-number
            v-model="form.temperature"
            :min="limits.temperatureMin"
            :max="limits.temperatureMax"
            :step="0.1"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.maxTokens')">
          <el-input-number
            v-model="form.max_tokens"
            :min="limits.maxTokensMin"
            :max="limits.maxTokensMax"
            :step="50"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.timeoutMinutes')">
          <el-input-number
            v-model="form.timeout_minutes"
            :min="timeoutMinutesMin"
            :max="timeoutMinutesMax"
            :step="1"
          />
        </el-form-item>

        <el-form-item :label="t('contacts.parser.fetchTimeoutSec')">
          <el-input-number
            v-model="form.fetch_timeout_sec"
            :min="fetchTimeoutSecMin"
            :max="fetchTimeoutSecMax"
            :step="1"
          />
        </el-form-item>
      </div>

      <el-form-item :label="t('contacts.parser.allowKeywords')">
        <el-input v-model="form.allow_path_keywords" type="textarea" :rows="2" />
        <div class="field-hint">{{ t('contacts.parser.keywordsHint') }}</div>
      </el-form-item>

      <el-form-item :label="t('contacts.parser.denyKeywords')">
        <el-input v-model="form.deny_path_keywords" type="textarea" :rows="2" />
      </el-form-item>

      <el-form-item :label="t('contacts.parser.emailFallback')">
        <el-switch v-model="form.use_email_domain_fallback" />
      </el-form-item>

      <el-form-item :label="t('contacts.parser.systemPrompt')">
        <el-input
          v-model="form.system_prompt"
          type="textarea"
          :rows="8"
          :placeholder="defaults.system_prompt || ''"
        />
        <div class="prompt-actions">
          <el-button link type="primary" @click="resetSystemPrompt">
            {{ t('contacts.parser.resetPrompt') }}
          </el-button>
          <el-button link @click="resetAllDefaults">
            {{ t('contacts.parser.resetDefaults') }}
          </el-button>
        </div>
      </el-form-item>

      <div class="form-actions">
        <el-button type="primary" :loading="saving" @click="saveSettings">
          {{ t('contacts.parser.save') }}
        </el-button>
        <el-button :disabled="loading || saving" @click="loadSettings">
          {{ t('common.refresh') }}
        </el-button>
      </div>
    </el-form>

    <el-divider />

    <section class="run-section">
      <h2>{{ t('contacts.parser.runTitle') }}</h2>
      <p class="run-hint">{{ t('contacts.parser.runHint') }}</p>
      <div class="run-ai">
        <el-checkbox v-model="useAi">{{ t('contacts.parser.runAi') }}</el-checkbox>
        <p class="run-hint">{{ t('contacts.parser.runAiHint') }}</p>
      </div>
      <el-button
        type="primary"
        :loading="running"
        :disabled="!selectedContactIds.length || !form.enabled"
        @click="runNow"
      >
        {{ t('contacts.parser.runNow') }}
      </el-button>
    </section>

    <el-divider />

    <section id="parser-runs" class="jobs-section">
      <div class="jobs-header">
        <h2>{{ t('contacts.parser.runsTitle') }}</h2>
        <el-button :loading="runsLoading" @click="loadRuns">{{ t('contacts.parser.jobsRefresh') }}</el-button>
      </div>

      <p v-if="!runs.length && !runsLoading" class="jobs-empty">{{ t('contacts.parser.runsEmpty') }}</p>

      <div v-for="run in runs" :key="run.id" class="job-card">
        <div class="job-meta">
          <el-tag v-if="run.mode === 'ai'" size="small" type="success">{{ t('contacts.parser.modeAi') }}</el-tag>
          {{ t('contacts.parser.runMeta', {
            id: run.id,
            status: statusLabel(run.status),
            processed: run.processed,
            total: run.total,
            proposals: run.proposals_count ?? 0,
            succeeded: run.succeeded,
            skipped: run.skipped,
            failed: run.failed
          }) }}
        </div>
        <div class="job-actions">
          <router-link
            v-if="run.status === 'done' || run.status === 'cancelled' || run.proposals_count"
            class="job-contact-link"
            :to="{ name: 'contacts-parse-propose-report', query: { run_id: run.id } }"
          >
            {{ t('contacts.parser.openReport') }}
          </router-link>
          <el-button
            v-if="run.status === 'running' || run.status === 'pending'"
            link
            type="warning"
            :loading="stoppingId === run.id"
            @click="stopRun(run.id)"
          >
            {{ t('contacts.parser.stopJob') }}
          </el-button>
          <el-button
            link
            type="danger"
            :loading="deletingId === run.id"
            @click="deleteRun(run.id)"
          >
            {{ t('contacts.parser.deleteRun') }}
          </el-button>
          <el-button link type="primary" @click="inspectRun(run.id)">
            {{ activeRun?.id === run.id ? t('common.refresh') : t('contacts.parser.jobsRefresh') }}
          </el-button>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import contactSiteParserService from '@/services/contactSiteParserService.js';

const PARSER_IDS_STORAGE_KEY = 'contactSiteParserIds';

const { t } = useI18n();
const route = useRoute();

const loading = ref(false);
const saving = ref(false);
const running = ref(false);
const useAi = ref(false);
const runsLoading = ref(false);
const models = ref([]);
const runs = ref([]);
const activeRun = ref(null);
const stoppingId = ref(null);
const deletingId = ref(null);
let pollTimer = null;

const form = reactive({
  enabled: false,
  schedule_enabled: false,
  interval_days: 7,
  schedule_batch_size: 10,
  job_concurrency: 4,
  ai_concurrency: 1,
  max_pages: 5,
  max_blog_pages: 1,
  allow_path_keywords: '',
  deny_path_keywords: '',
  use_email_domain_fallback: true,
  provider: 'ollama',
  model: '',
  system_prompt: '',
  temperature: 0.2,
  max_tokens: 600,
  timeout_minutes: 7,
  fetch_timeout_sec: 10
});

const defaults = reactive({
  enabled: false,
  schedule_enabled: false,
  interval_days: 7,
  schedule_batch_size: 10,
  job_concurrency: 4,
  ai_concurrency: 1,
  max_pages: 5,
  max_blog_pages: 1,
  allow_path_keywords: '',
  deny_path_keywords: '',
  use_email_domain_fallback: true,
  provider: 'ollama',
  model: null,
  system_prompt: '',
  temperature: 0.2,
  max_tokens: 600,
  timeout_ms: 420000,
  fetch_timeout_ms: 10000
});

const limits = reactive({
  temperatureMin: 0,
  temperatureMax: 2,
  maxTokensMin: 50,
  maxTokensMax: 4000,
  intervalDaysMin: 1,
  intervalDaysMax: 90,
  maxPagesMin: 1,
  maxPagesMax: 10,
  maxBlogPagesMin: 0,
  maxBlogPagesMax: 3,
  scheduleBatchSizeMin: 1,
  scheduleBatchSizeMax: 50,
  jobConcurrencyMin: 1,
  jobConcurrencyMax: 10,
  aiConcurrencyMin: 1,
  aiConcurrencyMax: 3
});

const providerOptions = [
  { value: 'ollama', label: 'Ollama' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'qwencloud', label: 'Qwen Cloud' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google' }
];

const timeoutMinutesMin = 1;
const timeoutMinutesMax = 30;
const fetchTimeoutSecMin = 3;
const fetchTimeoutSecMax = 30;

const selectedContactIds = computed(() => {
  const parseIds = (raw) => [...new Set(String(raw || '').split(',').map((id) => Number(id.trim())).filter((id) => Number.isInteger(id) && id > 0))];
  const fromQuery = parseIds(route.query.ids);
  const fromStorage = parseIds(sessionStorage.getItem(PARSER_IDS_STORAGE_KEY));
  // sessionStorage надёжнее длинного ?ids= (URL может обрезаться)
  if (fromStorage.length >= fromQuery.length && fromStorage.length > 0) return fromStorage;
  return fromQuery;
});

const filteredModels = computed(() => {
  const provider = form.provider;
  return (models.value || []).filter((item) => !provider || item.provider === provider);
});

function applySettings(settings = {}, defaultsPayload = {}) {
  Object.assign(defaults, defaultsPayload);
  if (defaultsPayload.limits) Object.assign(limits, defaultsPayload.limits);

  form.enabled = Boolean(settings.enabled);
  form.schedule_enabled = Boolean(settings.schedule_enabled);
  form.interval_days = Number(settings.interval_days) || defaults.interval_days;
  form.schedule_batch_size = Number(settings.schedule_batch_size) || defaults.schedule_batch_size;
  form.job_concurrency = Number(settings.job_concurrency) || defaults.job_concurrency || 4;
  form.ai_concurrency = Number(settings.ai_concurrency) || defaults.ai_concurrency || 1;
  form.max_pages = Number(settings.max_pages) || defaults.max_pages;
  form.max_blog_pages = Number(settings.max_blog_pages) ?? defaults.max_blog_pages;
  form.allow_path_keywords = settings.allow_path_keywords || defaults.allow_path_keywords || '';
  form.deny_path_keywords = settings.deny_path_keywords || defaults.deny_path_keywords || '';
  form.use_email_domain_fallback = settings.use_email_domain_fallback !== false;
  form.provider = settings.provider || 'ollama';
  form.model = settings.model || '';
  form.system_prompt = settings.system_prompt || defaults.system_prompt || '';
  form.temperature = Number(settings.temperature) || 0.2;
  form.max_tokens = Number(settings.max_tokens) || 600;
  form.timeout_minutes = Math.round((Number(settings.timeout_ms) || defaults.timeout_ms || 420000) / 60000);
  form.fetch_timeout_sec = Math.round((Number(settings.fetch_timeout_ms) || defaults.fetch_timeout_ms || 10000) / 1000);
}

async function loadSettings() {
  loading.value = true;
  try {
    const data = await contactSiteParserService.getSettings();
    applySettings(data.settings || {}, data.defaults || {});
    await loadModels();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.loadError'));
  } finally {
    loading.value = false;
  }
}

async function loadModels() {
  try {
    const data = await contactSiteParserService.getModels(form.provider);
    models.value = data.models || [];
  } catch {
    models.value = [];
  }
}

async function onProviderChange() {
  form.model = '';
  await loadModels();
}

function resetSystemPrompt() {
  form.system_prompt = defaults.system_prompt || '';
}

function resetAllDefaults() {
  applySettings(defaults, { ...defaults, limits: { ...limits } });
}

async function saveSettings() {
  saving.value = true;
  try {
    const payload = {
      enabled: form.enabled,
      schedule_enabled: form.schedule_enabled,
      interval_days: form.interval_days,
      schedule_batch_size: form.schedule_batch_size,
      job_concurrency: form.job_concurrency,
      ai_concurrency: form.ai_concurrency,
      max_pages: form.max_pages,
      max_blog_pages: form.max_blog_pages,
      allow_path_keywords: form.allow_path_keywords,
      deny_path_keywords: form.deny_path_keywords,
      use_email_domain_fallback: form.use_email_domain_fallback,
      provider: form.provider,
      model: form.model || null,
      system_prompt: form.system_prompt,
      temperature: form.temperature,
      max_tokens: form.max_tokens,
      timeout_ms: Math.round(form.timeout_minutes * 60000),
      fetch_timeout_ms: Math.round(form.fetch_timeout_sec * 1000)
    };
    const data = await contactSiteParserService.saveSettings(payload);
    applySettings(data.settings || {}, data.defaults || {});
    ElMessage.success(t('contacts.parser.saved'));
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.saveError'));
  } finally {
    saving.value = false;
  }
}

function statusLabel(status) {
  const map = {
    pending: t('contacts.parser.statusPending'),
    running: t('contacts.parser.statusRunning'),
    done: t('contacts.parser.statusDone'),
    failed: t('contacts.parser.statusFailed'),
    cancelled: t('contacts.parser.statusCancelled')
  };
  return map[status] || status;
}

async function loadRuns() {
  runsLoading.value = true;
  try {
    const data = await contactSiteParserService.listProposeRuns({ limit: 10 });
    runs.value = data.runs || [];
  } catch {
    runs.value = [];
  } finally {
    runsLoading.value = false;
  }
}

async function inspectRun(runId) {
  try {
    const data = await contactSiteParserService.getProposeRun(runId);
    activeRun.value = data.run || null;
    await loadRuns();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.loadError'));
  }
}

async function stopRun(runId) {
  stoppingId.value = runId;
  try {
    await contactSiteParserService.cancelProposeRun(runId);
    ElMessage.success(t('contacts.parser.stopRequested', { id: runId }));
    stopPolling();
    await loadRuns();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.stopError'));
  } finally {
    stoppingId.value = null;
  }
}

async function deleteRun(runId) {
  try {
    await ElMessageBox.confirm(t('contacts.parser.deleteRunConfirm', { id: runId }), {
      type: 'warning',
      confirmButtonText: t('contacts.parser.deleteRun'),
      cancelButtonText: t('common.cancel'),
    });
  } catch {
    return;
  }
  deletingId.value = runId;
  try {
    await contactSiteParserService.deleteProposeRun(runId);
    ElMessage.success(t('contacts.parser.deleteRunDone', { id: runId }));
    if (activeRun.value?.id === runId) activeRun.value = null;
    if (filtersRunMatch(runId)) stopPolling();
    await loadRuns();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.deleteRunError'));
  } finally {
    deletingId.value = null;
  }
}

function filtersRunMatch(runId) {
  return Number(activeRun.value?.id) === Number(runId);
}

async function runNow() {
  if (!selectedContactIds.value.length) return;
  running.value = true;
  try {
    const data = await contactSiteParserService.startProposeRun({
      userIds: selectedContactIds.value,
      mode: useAi.value ? 'ai' : 'legacy'
    });
    const runId = data.run?.id;
    ElMessage.success(t('contacts.parser.runStarted', { id: runId }));
    await loadRuns();
    if (runId) {
      await inspectRun(runId);
      startPolling(runId);
    }
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.parser.runError'));
  } finally {
    running.value = false;
  }
}

function startPolling(runId) {
  stopPolling();
  pollTimer = setInterval(async () => {
    try {
      const data = await contactSiteParserService.getProposeRun(runId);
      activeRun.value = data.run || null;
      await loadRuns();
      const status = data.run?.status;
      if (status === 'done' || status === 'failed' || status === 'cancelled') {
        stopPolling();
      }
    } catch {
      stopPolling();
    }
  }, 3000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

onMounted(async () => {
  await loadSettings();
  await loadRuns();
  if (route.hash === '#parser-runs') {
    requestAnimationFrame(() => {
      document.getElementById('parser-runs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
});

onUnmounted(() => {
  stopPolling();
});
</script>

<style scoped>
.parser-alert {
  margin-bottom: 16px;
}

.parser-form {
  margin-top: 8px;
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}

.field-hint {
  margin-top: 4px;
  font-size: var(--font-size-xs);
  color: var(--color-text-light);
}

.prompt-actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.form-actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.run-section h2,
.jobs-section h2 {
  margin: 0 0 8px;
  font-size: 1.15rem;
}

.run-ai {
  margin-bottom: 4px;
}

.run-ai .run-hint {
  margin-top: 2px;
}

.run-hint {
  margin: 0 0 12px;
  color: var(--color-text-light);
}

.jobs-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.jobs-empty {
  color: var(--color-text-light);
}

.job-card {
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  padding: 12px;
  margin-bottom: 10px;
  background: var(--color-white);
}

.job-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
}

.job-meta {
  font-size: 0.95rem;
  margin-bottom: 8px;
}

.job-results {
  margin: 8px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.job-result-row {
  font-size: var(--font-size-sm);
  color: var(--color-text-light);
}

.job-contact-link {
  margin-right: 8px;
  color: var(--color-primary);
  text-decoration: none;
}

.job-error {
  color: var(--color-danger);
}

.job-preview {
  color: var(--color-primary-dark);
}

@media (max-width: 768px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
}

/* TZ package C: bp normalized */

/* TZ package C stack */
@media (max-width: 768px) {
  .form-row,
  .live-grid,
  .video-stage-split,
  [class*="-grid"],
  [class*="Grid"] {
    grid-template-columns: 1fr !important;
  }
  .row, .actions, .toolbar, .filters, .form-actions {
    flex-wrap: wrap;
  }
}
</style>
