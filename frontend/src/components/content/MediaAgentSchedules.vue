<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <div class="sched">
    <header class="sched__head">
      <div>
        <h2>{{ t('content.media.agent.schedTitle') }}</h2>
        <p>{{ t('content.media.agent.schedLead') }}</p>
      </div>
      <button v-if="!form" type="button" class="sched__primary" @click="openForm()">
        {{ t('content.media.agent.schedNew') }}
      </button>
    </header>

    <p v-if="error || actionError" class="sched__err">{{ actionError || error }}</p>

    <form v-if="form" class="sched-form" @submit.prevent="save">
      <label class="sched-form__field">
        <span>{{ t('content.media.agent.schedPrompt') }}</span>
        <textarea
          v-model="form.prompt"
          rows="3"
          maxlength="2000"
          :placeholder="t('content.media.agent.schedPromptPlaceholder')"
        />
      </label>
      <label class="sched-form__field">
        <span>{{ t('content.media.agent.schedName') }}</span>
        <input v-model="form.title" type="text" maxlength="120" :placeholder="t('content.media.agent.schedNamePlaceholder')" />
      </label>

      <div class="sched-form__row">
        <label class="sched-form__field">
          <span>{{ t('content.media.agent.schedKind') }}</span>
          <select v-model="form.kind">
            <option v-for="kind in KINDS" :key="kind" :value="kind">{{ t(`content.media.agent.schedKinds.${kind}`) }}</option>
          </select>
        </label>
        <label v-if="form.kind === 'once'" class="sched-form__field">
          <span>{{ t('content.media.agent.schedDate') }}</span>
          <input v-model="form.date" type="date" />
        </label>
        <label v-if="form.kind === 'monthly'" class="sched-form__field">
          <span>{{ t('content.media.agent.schedMonthDay') }}</span>
          <input v-model.number="form.month_day" type="number" min="1" max="31" />
        </label>
        <label class="sched-form__field">
          <span>{{ t('content.media.agent.schedTime') }}</span>
          <input v-model="form.time" type="time" />
        </label>
      </div>

      <div v-if="form.kind === 'weekly'" class="sched-form__days">
        <label v-for="day in 7" :key="day" class="sched-form__chip" :class="{ 'is-on': form.weekdays.includes(day) }">
          <input v-model="form.weekdays" type="checkbox" :value="day" />
          {{ t(`content.media.agent.schedWeekdays.d${day}`) }}
        </label>
      </div>

      <fieldset class="sched-form__allow">
        <legend>{{ t('content.media.agent.schedAllow') }}</legend>
        <p>{{ t('content.media.agent.schedAllowHint') }}</p>
        <label v-for="tool in ALLOWED_TOOLS" :key="tool">
          <input v-model="form.allow_tools" type="checkbox" :value="tool" />
          {{ toolLabel(tool) }}
        </label>
      </fieldset>

      <label v-if="models.length" class="sched-form__field">
        <span>{{ t('content.media.agent.schedModel') }}</span>
        <select v-model="form.lead_model">
          <option value="">{{ t('content.media.agent.modelAuto') }}</option>
          <option v-for="m in models" :key="m.id" :value="m.id">{{ m.provider_title || m.provider }} · {{ m.model }}</option>
        </select>
      </label>

      <div class="sched-form__actions">
        <button type="submit" class="sched__primary" :disabled="busy || !form.prompt.trim()">
          {{ form.id ? t('common.save') : t('content.media.agent.schedCreate') }}
        </button>
        <button type="button" class="sched__ghost" :disabled="busy" @click="form = null">{{ t('common.cancel') }}</button>
      </div>
    </form>

    <p v-if="loaded && !schedules.length && !form" class="sched__muted">{{ t('content.media.agent.schedEmpty') }}</p>

    <article v-for="item in schedules" :key="item.id" class="sched-item" :class="{ 'is-off': !item.enabled }">
      <div class="sched-item__main">
        <div class="sched-item__title">
          <strong>{{ item.title }}</strong>
          <span v-if="item.unread" class="sched-item__unread">{{ item.unread }}</span>
          <span v-if="item.last_status === 'waiting_human'" class="sched-item__wait">{{ t('content.media.agent.schedWaiting') }}</span>
        </div>
        <span class="sched-item__when">{{ item.when }}</span>
        <small v-if="item.enabled && item.next_run_at">{{ t('content.media.agent.schedNext', { at: formatAt(item.next_run_at) }) }}</small>
        <small v-else-if="!item.enabled">{{ t('content.media.agent.schedOff') }}</small>
        <small v-if="item.last_run_at || item.last_status" class="sched-item__last" :class="`is-${item.last_status || 'none'}`">
          {{ statusLabel(item.last_status) }}<template v-if="item.last_run_at"> · {{ formatAt(item.last_run_at) }}</template><template v-if="item.last_note">: {{ item.last_note }}</template>
        </small>
        <small v-if="item.allow_tools.length" class="sched-item__allow">
          {{ t('content.media.agent.schedAllowed', { list: item.allow_tools.map(toolLabel).join(', ') }) }}
        </small>
      </div>
      <div class="sched-item__btns">
        <label class="sched-item__toggle" :title="t('content.media.agent.schedEnabled')">
          <input type="checkbox" :checked="item.enabled" :disabled="busy" @change="toggle(item, $event.target.checked)" />
          {{ t('content.media.agent.schedEnabled') }}
        </label>
        <button v-if="item.session_id" type="button" class="sched__ghost" @click="emit('open-chat', item)">
          {{ t('content.media.agent.schedOpenChat') }}
        </button>
        <button type="button" class="sched__ghost" :disabled="busy" @click="runNow(item)">{{ t('content.media.agent.schedRunNow') }}</button>
        <button type="button" class="sched__ghost" :disabled="busy" @click="openForm(item)">{{ t('common.edit') }}</button>
        <button type="button" class="sched__ghost sched__ghost--danger" :disabled="busy" @click="remove(item)">{{ t('common.delete') }}</button>
      </div>
    </article>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { createSchedule, deleteSchedule, runScheduleNow, updateSchedule } from '@/services/mediaAgentService';

defineProps({
  schedules: { type: Array, default: () => [] },
  loaded: { type: Boolean, default: false },
  error: { type: String, default: '' },
  models: { type: Array, default: () => [] },
});
const emit = defineEmits(['changed', 'open-chat']);

const { t, locale } = useI18n();

const KINDS = ['daily', 'weekly', 'monthly', 'once'];
const ALLOWED_TOOLS = [
  'tables.create',
  'tables.add_columns',
  'tables.add_rows',
  'tables.update_cells',
  'page.update',
  'blog.create_draft',
  'listing.create_draft',
  'memory.save',
];
const STATUSES = ['done', 'partial', 'failed', 'cancelled', 'waiting_human', 'skipped', 'running'];

const form = ref(null);
const busy = ref(false);
const actionError = ref('');

function mskToday() {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function openForm(item = null) {
  actionError.value = '';
  form.value = item
    ? {
      id: item.id,
      title: item.title,
      prompt: item.prompt,
      kind: item.kind,
      time: item.time,
      date: item.date || mskToday(),
      weekdays: [...(item.weekdays || [])],
      month_day: item.month_day || 1,
      allow_tools: [...(item.allow_tools || [])],
      lead_model: item.lead_model || '',
    }
    : { id: null, title: '', prompt: '', kind: 'daily', time: '09:00', date: mskToday(), weekdays: [1], month_day: 1, allow_tools: [], lead_model: '' };
}

function payload(f) {
  return {
    title: f.title.trim(),
    prompt: f.prompt.trim(),
    kind: f.kind,
    time: f.time,
    date: f.kind === 'once' ? f.date : null,
    weekdays: f.kind === 'weekly' ? f.weekdays : [],
    month_day: f.kind === 'monthly' ? f.month_day : null,
    allow_tools: f.allow_tools,
    lead_model: f.lead_model,
  };
}

function failText(e) {
  return e.response?.data?.error || e.message || t('content.media.agent.schedFailed');
}

async function act(fn) {
  busy.value = true;
  actionError.value = '';
  try {
    await fn();
    emit('changed');
    return true;
  } catch (e) {
    actionError.value = failText(e);
    return false;
  } finally {
    busy.value = false;
  }
}

async function save() {
  const f = form.value;
  const ok = await act(() => (f.id ? updateSchedule(f.id, payload(f)) : createSchedule(payload(f))));
  if (ok) form.value = null;
}

function toggle(item, enabled) {
  return act(() => updateSchedule(item.id, { enabled }));
}

function runNow(item) {
  return act(() => runScheduleNow(item.id));
}

function remove(item) {
  if (!window.confirm(t('content.media.agent.schedDeleteConfirm', { title: item.title }))) return null;
  return act(() => deleteSchedule(item.id));
}

function toolLabel(tool) {
  return t(`content.media.agent.schedTools.${tool.replace(/\./g, '_')}`);
}

function statusLabel(status) {
  return STATUSES.includes(status) ? t(`content.media.agent.schedStatus.${status}`) : t('content.media.agent.schedStatus.none');
}

function formatAt(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const text = date.toLocaleString(locale.value, {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${text} ${t('content.media.agent.schedMsk')}`;
}
</script>

<style scoped>
.sched {
  padding: 28px 36px 48px;
  max-width: 900px;
}

.sched__head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}

.sched__head h2 {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 700;
  color: #111827;
}

.sched__head p,
.sched__muted {
  margin: 6px 0 0;
  color: #6b7280;
}

.sched__err {
  color: #b42318;
}

.sched__primary,
.sched__ghost {
  border-radius: 999px;
  padding: 8px 16px;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}

.sched__primary {
  border: 0;
  background: #111827;
  color: #fff;
}

.sched__ghost {
  border: 1px solid #e5e7eb;
  background: #fff;
  color: #111827;
  padding: 6px 12px;
  font-size: 0.88rem;
}

.sched__ghost--danger {
  color: #b42318;
}

.sched__primary:disabled,
.sched__ghost:disabled {
  opacity: 0.5;
  cursor: default;
}

.sched-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 20px 0;
  padding: 16px;
  border: 1px solid #e9ecef;
  border-radius: 12px;
  background: #fafafa;
}

.sched-form__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.88rem;
  color: #374151;
}

.sched-form__field textarea,
.sched-form__field input,
.sched-form__field select {
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 7px 10px;
  font: inherit;
  background: #fff;
}

.sched-form__field textarea {
  resize: vertical;
}

.sched-form__row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.sched-form__days {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sched-form__chip {
  border: 1px solid #e5e7eb;
  border-radius: 999px;
  padding: 4px 12px;
  background: #fff;
  cursor: pointer;
  font-size: 0.88rem;
}

.sched-form__chip input {
  display: none;
}

.sched-form__chip.is-on {
  background: #111827;
  border-color: #111827;
  color: #fff;
}

.sched-form__allow {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 4px 12px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  font-size: 0.88rem;
}

.sched-form__allow legend {
  padding: 0 4px;
  font-weight: 600;
}

.sched-form__allow p {
  grid-column: 1 / -1;
  margin: 0 0 4px;
  color: #6b7280;
}

.sched-form__actions {
  display: flex;
  gap: 8px;
}

.sched-item {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding: 12px 14px;
  border: 1px solid #e9ecef;
  border-radius: 10px;
  background: #fff;
}

.sched-item.is-off {
  opacity: 0.65;
}

.sched-item__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.sched-item__title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sched-item__unread {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #2563eb;
  color: #fff;
  font-size: 0.75rem;
  line-height: 20px;
  text-align: center;
}

.sched-item__wait {
  padding: 1px 8px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  font-size: 0.75rem;
}

.sched-item__when {
  color: #374151;
}

.sched-item small {
  color: #6b7280;
  overflow-wrap: anywhere;
}

.sched-item__last.is-failed {
  color: #b42318;
}

.sched-item__last.is-skipped {
  color: #92400e;
}

.sched-item__btns {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-content: flex-start;
  gap: 6px;
  max-width: 340px;
}

.sched-item__toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.88rem;
  color: #374151;
}
</style>
