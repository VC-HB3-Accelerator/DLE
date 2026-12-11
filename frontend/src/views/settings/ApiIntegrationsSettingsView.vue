<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  API интеграции: формы ключей внешних сервисов (шаблоны или своя форма).
  Секреты только на запись: после сохранения видна маска, пустое поле при сохранении — «не менять».
-->
<template>
  <AdminPageShell
    :title="t('settings.security.integrations.apiCardTitle')"
    :show-close="true"
    fallback="/settings/security/integrations"
    variant="panel"
  >
    <p class="ai-intro">{{ t('settings.security.integrations.intro') }}</p>
    <p v-if="notice" class="ai-notice" :class="{ 'is-error': noticeError }">{{ notice }}</p>

    <p v-if="loading" class="ai-muted">{{ t('common.loading') }}</p>
    <p v-else-if="loadError" class="ai-notice is-error">{{ t('settings.security.integrations.loadError') }}</p>

    <template v-else-if="form">
      <form class="ai-form" @submit.prevent="save">
        <h3>{{ t(form.id ? 'settings.security.integrations.editTitle' : 'settings.security.integrations.newTitle') }}</h3>
        <div class="form-group">
          <label class="form-label" for="ai-name">{{ t('settings.security.integrations.name') }}</label>
          <input id="ai-name" v-model="form.name" class="form-control" maxlength="200" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="ai-code">{{ t('settings.security.integrations.code') }}</label>
          <input
            id="ai-code"
            v-model="form.code"
            class="form-control"
            maxlength="64"
            pattern="[a-z][a-z0-9_]+"
            :disabled="Boolean(form.id) || form.preset"
            required
          />
          <small class="ai-muted">{{ t('settings.security.integrations.codeHint') }}</small>
        </div>
        <div class="form-group">
          <label class="form-label" for="ai-descr">{{ t('settings.security.integrations.descriptionLabel') }}</label>
          <textarea id="ai-descr" v-model="form.description" class="form-control" rows="2" maxlength="1000" />
        </div>

        <fieldset v-if="!form.preset" class="ai-builder">
          <legend>{{ t('settings.security.integrations.fieldsTitle') }}</legend>
          <div v-for="(f, i) in form.fields" :key="i" class="ai-builder-row">
            <input
              v-model="f.key"
              class="form-control"
              maxlength="40"
              pattern="[a-z][a-z0-9_]*"
              :placeholder="t('settings.security.integrations.fieldKey')"
              :aria-label="t('settings.security.integrations.fieldKey')"
              required
            />
            <input
              v-model="f.label"
              class="form-control"
              maxlength="120"
              :placeholder="t('settings.security.integrations.fieldLabel')"
              :aria-label="t('settings.security.integrations.fieldLabel')"
              required
            />
            <select v-model="f.type" class="form-control" :aria-label="t('settings.security.integrations.fieldType')">
              <option v-for="type in FIELD_TYPES" :key="type" :value="type">
                {{ t(`settings.security.integrations.types.${type}`) }}
              </option>
            </select>
            <label class="ai-check">
              <input v-model="f.required" type="checkbox" />
              {{ t('settings.security.integrations.required') }}
            </label>
            <button
              type="button"
              class="btn btn-ghost"
              :disabled="form.fields.length <= 1"
              @click="form.fields.splice(i, 1)"
            >
              {{ t('settings.security.integrations.removeField') }}
            </button>
          </div>
          <button type="button" class="btn btn-ghost ai-add-field" :disabled="form.fields.length >= 20" @click="addField">
            {{ t('settings.security.integrations.addField') }}
          </button>
        </fieldset>

        <fieldset class="ai-values">
          <legend>{{ t('settings.security.integrations.valuesTitle') }}</legend>
          <div v-for="f in valueFields" :key="f.key" class="form-group">
            <label class="form-label" :for="`ai-v-${f.key}`">
              {{ f.label }}<span v-if="f.required" class="ai-req"> *</span>
            </label>
            <div class="ai-value-row">
              <input
                :id="`ai-v-${f.key}`"
                v-model="form.values[f.key]"
                class="form-control"
                :type="f.type === 'secret' ? 'password' : f.type === 'url' ? 'url' : 'text'"
                autocomplete="new-password"
                maxlength="4000"
                :placeholder="placeholderFor(f)"
                :required="f.required && !form.filled[f.key]"
              />
              <button
                v-if="form.id && form.filled[f.key]"
                type="button"
                class="btn btn-ghost"
                @click="toggleClear(f.key)"
              >
                {{ t(form.clear.includes(f.key) ? 'common.cancel' : 'settings.security.integrations.clearValue') }}
              </button>
            </div>
            <small v-if="form.clear.includes(f.key)" class="ai-warn">{{ t('settings.security.integrations.willClear') }}</small>
          </div>
        </fieldset>

        <label class="ai-check">
          <input v-model="form.enabled" type="checkbox" />
          {{ t('settings.security.integrations.enabled') }}
        </label>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="busy">{{ t('common.save') }}</button>
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="closeForm">{{ t('common.cancel') }}</button>
        </div>
      </form>
    </template>

    <div v-else-if="picking" class="ai-picker">
      <h3>{{ t('settings.security.integrations.pickTitle') }}</h3>
      <div class="ai-tiles">
        <button v-for="tpl in templates" :key="tpl.code" type="button" class="ai-tile" @click="openCreate(tpl)">
          <strong>{{ tpl.name }}</strong>
          <span>{{ tpl.description }}</span>
        </button>
        <button type="button" class="ai-tile" @click="openCreate(null)">
          <strong>{{ t('settings.security.integrations.custom') }}</strong>
          <span>{{ t('settings.security.integrations.customHint') }}</span>
        </button>
      </div>
      <button type="button" class="btn btn-ghost" @click="picking = false">{{ t('common.cancel') }}</button>
    </div>

    <template v-else>
      <div class="ai-toolbar">
        <button type="button" class="btn btn-primary" @click="picking = true">
          {{ t('settings.security.integrations.add') }}
        </button>
      </div>
      <p v-if="!items.length" class="ai-muted">{{ t('settings.security.integrations.empty') }}</p>
      <article v-for="it in items" :key="it.id" class="ai-card">
        <header class="ai-card-head">
          <strong>{{ it.name }}</strong>
          <code>{{ it.code }}</code>
          <span class="ai-status" :class="{ 'is-off': !it.enabled }">
            {{ t(it.enabled ? 'settings.security.integrations.enabled' : 'settings.security.integrations.disabled') }}
          </span>
        </header>
        <p v-if="it.description" class="ai-muted">{{ it.description }}</p>
        <dl class="ai-fields">
          <template v-for="f in it.fields" :key="f.key">
            <dt>{{ f.label }}</dt>
            <dd :class="{ 'ai-muted': !f.filled }">{{ f.filled ? f.value : t('settings.security.integrations.notSet') }}</dd>
          </template>
        </dl>
        <p v-if="testResult[it.id]" class="ai-notice" :class="{ 'is-error': !testResult[it.id].ok }">
          {{ testResult[it.id].message }}
        </p>
        <div class="form-actions">
          <button type="button" class="btn btn-primary" @click="openEdit(it)">{{ t('settings.security.integrations.edit') }}</button>
          <button v-if="it.testable" type="button" class="btn btn-ghost" :disabled="testing === it.id" @click="runTest(it)">
            {{ t(testing === it.id ? 'settings.security.integrations.testing' : 'settings.security.integrations.test') }}
          </button>
          <button type="button" class="btn btn-danger" @click="removeItem(it)">{{ t('settings.security.integrations.remove') }}</button>
        </div>
      </article>
    </template>
  </AdminPageShell>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import apiIntegrationsService from '@/services/apiIntegrationsService';

const FIELD_TYPES = ['secret', 'text', 'url'];

const { t } = useI18n();
const loading = ref(true);
const loadError = ref(false);
const items = ref([]);
const templates = ref([]);
const picking = ref(false);
const form = ref(null);
const busy = ref(false);
const notice = ref('');
const noticeError = ref(false);
const testing = ref(null);
const testResult = reactive({});

const valueFields = computed(() => (form.value?.fields || []).filter((f) => /^[a-z][a-z0-9_]*$/.test(f.key) && f.label));

function setNotice(text, isError = false) {
  notice.value = text;
  noticeError.value = isError;
}

async function load() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await apiIntegrationsService.list();
    items.value = data.items || [];
    templates.value = data.templates || [];
  } catch (e) {
    console.error('[ApiIntegrations] load', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

const copyField = ({ key, label, type, required }) => ({ key, label, type, required: Boolean(required) });

function openCreate(tpl) {
  picking.value = false;
  setNotice('');
  const fields = tpl ? tpl.fields.map(copyField) : [{ key: 'api_key', label: t('settings.security.integrations.defaultKeyLabel'), type: 'secret', required: true }];
  form.value = {
    id: null,
    preset: Boolean(tpl),
    code: tpl?.code || '',
    name: tpl?.name || '',
    description: tpl?.description || '',
    fields,
    values: Object.fromEntries((tpl?.fields || []).map((f) => [f.key, f.default || ''])),
    filled: {},
    clear: [],
    enabled: true,
  };
}

function openEdit(it) {
  setNotice('');
  form.value = {
    id: it.id,
    preset: it.preset,
    code: it.code,
    name: it.name,
    description: it.description,
    fields: it.fields.map(copyField),
    values: Object.fromEntries(it.fields.map((f) => [f.key, f.type === 'secret' ? '' : f.value])),
    filled: Object.fromEntries(it.fields.map((f) => [f.key, f.filled ? f.value : ''])),
    clear: [],
    enabled: it.enabled,
  };
}

function closeForm() {
  form.value = null;
}

function addField() {
  form.value.fields.push({ key: '', label: '', type: 'secret', required: false });
}

function toggleClear(key) {
  const list = form.value.clear;
  form.value.clear = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

function placeholderFor(f) {
  const saved = form.value.filled[f.key];
  return f.type === 'secret' && saved ? t('settings.security.integrations.savedSecret', { mask: saved }) : '';
}

async function save() {
  const f = form.value;
  const payload = {
    name: f.name,
    description: f.description,
    enabled: f.enabled,
    values: Object.fromEntries(Object.entries(f.values).filter(([, v]) => String(v ?? '').trim())),
    clear: f.clear,
  };
  if (!f.preset) payload.fields = f.fields;
  busy.value = true;
  try {
    if (f.id) await apiIntegrationsService.update(f.id, payload);
    else await apiIntegrationsService.create({ ...payload, code: f.code });
    form.value = null;
    setNotice(t('settings.security.integrations.saved'));
    await load();
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  } finally {
    busy.value = false;
  }
}

async function runTest(it) {
  testing.value = it.id;
  try {
    testResult[it.id] = await apiIntegrationsService.test(it.id);
  } catch (e) {
    testResult[it.id] = { ok: false, message: e?.response?.data?.error || t('settings.security.integrations.saveError') };
  } finally {
    testing.value = null;
  }
}

async function removeItem(it) {
  if (!window.confirm(t('settings.security.integrations.confirmRemove', { name: it.name }))) return;
  try {
    await apiIntegrationsService.remove(it.id);
    delete testResult[it.id];
    setNotice(t('settings.security.integrations.removed'));
    await load();
  } catch (e) {
    setNotice(e?.response?.data?.error || t('settings.security.integrations.saveError'), true);
  }
}

onMounted(load);
</script>

<style scoped>
.ai-intro,
.ai-muted {
  margin: 0;
  color: var(--theme-text-muted, #666);
  font-size: var(--font-size-sm, 14px);
}

.ai-intro {
  margin-bottom: var(--spacing-md, 16px);
}

.ai-notice {
  margin: 0 0 var(--spacing-md, 16px);
  color: var(--success, #1b7a3d);
}

.ai-notice.is-error,
.ai-warn {
  color: var(--danger, #b00020);
}

.ai-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--spacing-md, 16px);
}

.ai-card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  margin-bottom: var(--spacing-md, 16px);
  padding: var(--spacing-md, 16px);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg, 8px);
}

.ai-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm, 8px);
}

.ai-card-head code {
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--color-light);
  font-size: 13px;
}

.ai-status {
  margin-left: auto;
  font-size: 13px;
  color: var(--success, #1b7a3d);
}

.ai-status.is-off {
  color: var(--theme-text-muted, #666);
}

.ai-fields {
  display: grid;
  grid-template-columns: minmax(140px, max-content) 1fr;
  gap: 4px 16px;
  margin: 0;
  font-size: 14px;
}

.ai-fields dt {
  color: var(--theme-text-muted, #666);
}

.ai-fields dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.ai-form,
.ai-picker {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 16px);
}

.ai-form h3,
.ai-picker h3 {
  margin: 0;
}

.ai-builder,
.ai-values {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  margin: 0;
  padding: var(--spacing-md, 16px);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg, 8px);
}

.ai-builder legend,
.ai-values legend {
  padding: 0 6px;
  font-weight: 600;
}

.ai-builder-row {
  display: grid;
  grid-template-columns: 1fr 2fr 1fr auto auto;
  gap: var(--spacing-sm, 8px);
  align-items: center;
}

.ai-add-field {
  align-self: flex-start;
}

.ai-value-row {
  display: flex;
  gap: var(--spacing-sm, 8px);
}

.ai-value-row .form-control {
  flex: 1 1 auto;
}

.ai-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  white-space: nowrap;
}

.ai-req {
  color: var(--danger, #b00020);
}

.ai-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--spacing-sm, 8px);
}

.ai-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--spacing-md, 16px);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg, 8px);
  background: var(--color-light);
  color: var(--color-dark);
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.ai-tile:hover,
.ai-tile:focus-visible {
  border-color: var(--color-grey);
  background: var(--color-grey-light);
  outline: none;
}

.ai-tile span {
  color: var(--theme-text-muted, #666);
}

@media (max-width: 768px) {
  .ai-builder-row {
    grid-template-columns: 1fr 1fr;
  }

  .ai-fields {
    grid-template-columns: 1fr;
  }

  .ai-fields dd {
    margin-bottom: 6px;
  }
}
</style>
