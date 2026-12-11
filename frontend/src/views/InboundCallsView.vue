<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  «Входящие звонки»: журнал звонков гость/пользователь → редактор, записи, пул линий.
  SoT: ТЗ/новые/TZ_GUEST_EDITOR_AUDIO_INBOUND.ru.md §7.1
-->

<template>
  <BaseLayout>
    <div class="inbound-header page-with-close">
      <PageCloseButton :fallback="{ name: 'contacts-list' }" />
      <span>{{ t('inboundCalls.journal.title') }}</span>
      <span v-if="unseen > 0" class="inbound-badge">{{ unseen }}</span>
    </div>
    <p class="inbound-subtitle">{{ t('inboundCalls.journal.subtitle') }}</p>

    <nav class="inbound-tabs" :aria-label="t('inboundCalls.journal.title')">
      <router-link :to="{ name: 'inbound-calls' }" class="inbound-tab is-active">
        {{ t('inboundCalls.journal.title') }}
      </router-link>
      <router-link :to="{ name: 'personal-calls' }" class="inbound-tab">
        {{ t('contacts.personalCalls') }}
      </router-link>
    </nav>

    <section class="inbound-pool">
      <h3 class="inbound-pool__title">{{ t('inboundCalls.pool.title') }}</h3>
      <p class="inbound-pool__hint">{{ t('inboundCalls.pool.hint') }}</p>
      <p v-if="settings?.fallback_used" class="inbound-pool__hint inbound-pool__hint--warn">
        {{ t('inboundCalls.pool.fallback') }}
      </p>
      <div class="inbound-pool__lines">
        <label v-for="(_, idx) in poolDraft" :key="idx" class="inbound-pool__line">
          <span class="inbound-pool__label">{{ t('inboundCalls.pool.line', { n: idx + 1 }) }}</span>
          <select v-model="poolDraft[idx]" class="inbound-pool__select">
            <option :value="null">{{ t('inboundCalls.pool.none') }}</option>
            <option v-for="editor in editors" :key="editor.id" :value="editor.id">{{ editor.name }}</option>
          </select>
          <span v-if="lineState(poolDraft[idx])" class="inbound-state" :class="`inbound-state--${lineState(poolDraft[idx])}`">
            {{ t(`inboundCalls.pool.state.${lineState(poolDraft[idx])}`) }}
          </span>
        </label>
      </div>
      <el-button type="primary" size="small" :loading="savingPool" @click="savePool">
        {{ t('inboundCalls.pool.save') }}
      </el-button>
    </section>

    <div class="inbound-toolbar">
      <div class="inbound-filters" role="tablist">
        <button
          v-for="f in filters"
          :key="f.id"
          type="button"
          class="inbound-filter"
          :class="{ 'is-active': filter === f.id }"
          @click="setFilter(f.id)"
        >{{ f.label }}</button>
      </div>
      <div class="inbound-toolbar__actions">
        <el-button
          v-if="selectedIds.length"
          type="danger"
          size="small"
          :loading="deleting"
          @click="removeCalls(selectedIds)"
        >{{ t('inboundCalls.journal.deleteSelected', { n: selectedIds.length }) }}</el-button>
        <el-button size="small" @click="reload">{{ t('inboundCalls.journal.refresh') }}</el-button>
        <el-button v-if="unseen > 0" size="small" @click="markSeen">{{ t('inboundCalls.journal.markSeen') }}</el-button>
      </div>
    </div>

    <div v-if="loading && !items.length" class="inbound-empty">…</div>
    <div v-else-if="!items.length" class="inbound-empty">{{ t('inboundCalls.journal.empty') }}</div>

    <div v-else class="inbound-table-wrap">
      <table class="inbound-table">
        <thead>
          <tr>
            <th class="inbound-check">
              <input
                type="checkbox"
                :checked="allSelected"
                :indeterminate="selectedIds.length > 0 && !allSelected"
                :disabled="!deletableIds.length"
                :aria-label="t('inboundCalls.journal.selectAll')"
                @change="toggleAll($event.target.checked)"
              />
            </th>
            <th>{{ t('inboundCalls.journal.colTime') }}</th>
            <th>{{ t('inboundCalls.journal.colCaller') }}</th>
            <th>{{ t('inboundCalls.journal.colSource') }}</th>
            <th>{{ t('inboundCalls.journal.colOutcome') }}</th>
            <th>{{ t('inboundCalls.journal.colAnswered') }}</th>
            <th>{{ t('inboundCalls.journal.colDuration') }}</th>
            <th>{{ t('inboundCalls.journal.colRecording') }}</th>
            <th>{{ t('inboundCalls.journal.colContact') }}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id" :class="{ 'is-unseen': !item.seen, 'is-selected': selected.has(item.id) }">
            <td class="inbound-check">
              <input
                type="checkbox"
                :checked="selected.has(item.id)"
                :disabled="item.status !== 'ended'"
                :aria-label="t('inboundCalls.journal.select')"
                @change="toggleOne(item.id, $event.target.checked)"
              />
            </td>
            <td class="inbound-nowrap">{{ formatDate(item.created_at) }}</td>
            <td>
              <span>{{ item.caller_kind === 'user' ? t('inboundCalls.journal.user') : t('inboundCalls.journal.guest') }}</span>
              <router-link
                v-if="item.contact_user_id"
                class="inbound-link"
                :to="`/contacts/${item.contact_user_id}`"
              >{{ t('inboundCalls.journal.openContact') }} #{{ item.contact_user_id }}</router-link>
            </td>
            <td class="inbound-source">{{ item.page?.title || (item.page ? `#${item.page.id}` : '—') }}</td>
            <td>
              <span class="inbound-outcome" :class="`inbound-outcome--${item.outcome || 'active'}`">
                {{ t(`inboundCalls.outcome.${item.outcome || 'active'}`) }}
              </span>
              <span v-if="!item.seen" class="inbound-tag">{{ t('inboundCalls.journal.new') }}</span>
              <span v-if="item.handoff_ai" class="inbound-tag inbound-tag--muted">{{ t('inboundCalls.journal.handoffAi') }}</span>
            </td>
            <td>{{ item.answered_by_name || '—' }}</td>
            <td class="inbound-nowrap">{{ item.duration_seconds != null ? formatDuration(item.duration_seconds) : '—' }}</td>
            <td>
              <audio
                v-if="item.has_recording"
                class="inbound-audio"
                controls
                preload="none"
                :src="inboundCallService.recordingUrl(item.id)"
              />
              <span v-else>{{ t(`inboundCalls.recording.${item.recording || 'none'}`) }}</span>
            </td>
            <td class="inbound-contact">
              <div v-if="item.contact_phone">
                <a :href="`tel:${item.contact_phone}`">{{ item.contact_phone }}</a>
              </div>
              <div v-if="item.contact_telegram">{{ item.contact_telegram }}</div>
              <span v-if="!item.contact_phone && !item.contact_telegram">—</span>
            </td>
            <td class="inbound-row-actions">
              <button
                v-if="item.status === 'ended'"
                type="button"
                class="inbound-delete"
                :disabled="deleting"
                :title="t('inboundCalls.journal.delete')"
                :aria-label="t('inboundCalls.journal.delete')"
                @click="removeCalls([item.id])"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
                </svg>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="items.length < total" class="inbound-more">
      <el-button :loading="loading" @click="loadMore">{{ t('inboundCalls.journal.loadMore') }}</el-button>
    </div>
  </BaseLayout>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import BaseLayout from '@/components/BaseLayout.vue';
import PageCloseButton from '@/components/PageCloseButton.vue';
import inboundCallService from '@/services/inboundCallService';
import websocketServiceModule from '@/services/websocketService';
import { useAuthContext } from '@/composables/useAuth';

const PAGE_SIZE = 50;

const { t, locale } = useI18n();
const { userId } = useAuthContext();
const { websocketService } = websocketServiceModule;

const items = ref([]);
const total = ref(0);
const loading = ref(false);
const filter = ref('all');
const unseen = ref(0);
const settings = ref(null);
const editors = ref([]);
const poolDraft = ref([null, null]);
const savingPool = ref(false);
const selected = ref(new Set());
const deleting = ref(false);

const deletableIds = computed(() => items.value.filter((i) => i.status === 'ended').map((i) => i.id));
const selectedIds = computed(() => deletableIds.value.filter((id) => selected.value.has(id)));
const allSelected = computed(() => deletableIds.value.length > 0 && selectedIds.value.length === deletableIds.value.length);

let reloadTimer = null;
let unsubscribeJournal = null;

const filters = computed(() => [
  { id: 'all', label: t('inboundCalls.journal.filterAll') },
  { id: 'missed', label: t('inboundCalls.journal.filterMissed') },
  { id: 'answered', label: t('inboundCalls.journal.filterAnswered') },
  { id: 'mine', label: t('inboundCalls.journal.filterMine') }
]);

function filterParams() {
  if (filter.value === 'missed') return { outcome: 'missed_all' };
  if (filter.value === 'answered') return { outcome: 'answered' };
  if (filter.value === 'mine') return { answered_by: userId.value };
  return {};
}

function formatDate(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(locale.value === 'en' ? 'en-US' : 'ru-RU');
  } catch {
    return String(value);
  }
}

function formatDuration(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function lineState(editorId) {
  if (!editorId) return null;
  return settings.value?.lines?.find((l) => l.user_id === editorId)?.state || null;
}

async function loadPage({ append = false } = {}) {
  loading.value = true;
  try {
    const data = await inboundCallService.journal({
      limit: PAGE_SIZE,
      offset: append ? items.value.length : 0,
      ...filterParams()
    });
    items.value = append ? [...items.value, ...(data.items || [])] : (data.items || []);
    total.value = Number(data.total || 0);
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('inboundCalls.journal.loadError'));
  } finally {
    loading.value = false;
  }
}

async function loadUnseen() {
  try {
    unseen.value = await inboundCallService.unseenCount();
  } catch {
    /* ignore */
  }
}

async function loadSettings() {
  try {
    const data = await inboundCallService.getSettings();
    settings.value = data;
    editors.value = data.editors || [];
    const ids = data.pool_user_ids || [];
    poolDraft.value = [ids[0] ?? null, ids[1] ?? null];
  } catch {
    /* ignore */
  }
}

function reload() {
  loadPage();
  loadUnseen();
  loadSettings();
}

function loadMore() {
  loadPage({ append: true });
}

function setFilter(id) {
  if (filter.value === id) return;
  filter.value = id;
  loadPage();
}

async function markSeen() {
  try {
    await inboundCallService.markSeen();
    unseen.value = 0;
    items.value = items.value.map((i) => ({ ...i, seen: true }));
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('inboundCalls.journal.loadError'));
  }
}

async function savePool() {
  savingPool.value = true;
  try {
    const ids = poolDraft.value.filter((id) => id != null);
    await inboundCallService.saveSettings(ids);
    ElMessage.success(t('inboundCalls.pool.saved'));
    await loadSettings();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('inboundCalls.pool.saveError'));
  } finally {
    savingPool.value = false;
  }
}

function toggleOne(id, checked) {
  const next = new Set(selected.value);
  if (checked) next.add(id);
  else next.delete(id);
  selected.value = next;
}

function toggleAll(checked) {
  selected.value = checked ? new Set(deletableIds.value) : new Set();
}

async function removeCalls(ids) {
  if (!ids.length || deleting.value) return;
  try {
    await ElMessageBox.confirm(
      t('inboundCalls.journal.deleteConfirm', { n: ids.length }),
      t('inboundCalls.journal.delete'),
      {
        type: 'warning',
        confirmButtonText: t('inboundCalls.journal.delete'),
        cancelButtonText: t('common.cancel')
      }
    );
  } catch {
    return;
  }
  deleting.value = true;
  try {
    const data = await inboundCallService.deleteCalls(ids);
    const gone = new Set(data.deleted || []);
    items.value = items.value.filter((i) => !gone.has(i.id));
    total.value = Math.max(0, total.value - gone.size);
    selected.value = new Set([...selected.value].filter((id) => !gone.has(id)));
    ElMessage.success(t('inboundCalls.journal.deleted', { n: gone.size }));
    loadUnseen();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('inboundCalls.journal.deleteError'));
  } finally {
    deleting.value = false;
  }
}

function scheduleReload() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    loadPage();
    loadUnseen();
  }, 400);
}

onMounted(() => {
  reload();
  unsubscribeJournal = websocketService.onPersistent('inbound-calls-journal-updated', scheduleReload);
});

onUnmounted(() => {
  unsubscribeJournal?.();
  if (reloadTimer) clearTimeout(reloadTimer);
});
</script>

<style scoped>
.inbound-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
  font-size: var(--font-size-lg);
  font-weight: 600;
}

.inbound-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  padding: 0 6px;
  border-radius: var(--block-radius);
  background: var(--color-danger);
  color: var(--color-white);
  font-size: var(--font-size-sm);
}

.inbound-subtitle {
  margin: 0 0 16px;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
}

.inbound-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 45%, white);
}

.inbound-tab {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-decoration: none;
}

.inbound-tab:hover,
.inbound-tab.router-link-active,
.inbound-tab.is-active {
  background: var(--color-white);
  color: var(--color-text);
  box-shadow: 0 1px 3px color-mix(in srgb, #000 12%, transparent);
}

.inbound-pool {
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
  padding: 12px 14px;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}

.inbound-pool__title {
  margin: 0;
  font-size: 1rem;
}

.inbound-pool__hint {
  margin: 0;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
}

.inbound-pool__hint--warn {
  color: var(--color-warning, #b7791f);
}

.inbound-pool__lines {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
}

.inbound-pool__line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.inbound-pool__label {
  font-size: var(--font-size-sm);
  color: var(--color-grey);
}

.inbound-pool__select {
  min-width: 200px;
  padding: 6px 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-white);
  color: var(--color-text);
}

.inbound-state {
  font-size: 0.78rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 50%, white);
  color: var(--color-text);
}

.inbound-state--available {
  background: color-mix(in srgb, #1f9d55 18%, white);
  color: #1f7a45;
}

.inbound-state--on_call {
  background: color-mix(in srgb, #3182ce 18%, white);
  color: #2b6cb0;
}

.inbound-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.inbound-filters {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 45%, white);
}

.inbound-filter {
  appearance: none;
  border: 0;
  background: transparent;
  border-radius: 999px;
  padding: 6px 14px;
  cursor: pointer;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
}

.inbound-filter.is-active {
  background: var(--color-white);
  color: var(--color-text);
  box-shadow: 0 1px 3px color-mix(in srgb, #000 12%, transparent);
}

.inbound-toolbar__actions {
  display: flex;
  gap: 8px;
}

.inbound-empty {
  padding: 24px 0;
  color: var(--color-grey);
}

.inbound-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
}

.inbound-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-size-sm);
}

.inbound-table th,
.inbound-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--color-border);
  text-align: left;
  vertical-align: top;
}

.inbound-table th {
  font-weight: 600;
  color: var(--color-grey);
  white-space: nowrap;
}

.inbound-table tr.is-unseen td {
  background: color-mix(in srgb, #f5a623 7%, white);
}

.inbound-nowrap {
  white-space: nowrap;
}

.inbound-table tr.is-selected td {
  background: color-mix(in srgb, var(--color-primary) 8%, white);
}

.inbound-check {
  width: 32px;
}

.inbound-check input {
  width: 16px;
  height: 16px;
  cursor: pointer;
}

.inbound-check input:disabled {
  cursor: not-allowed;
}

.inbound-row-actions {
  width: 40px;
}

.inbound-delete {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 4px;
  border-radius: 6px;
  color: var(--color-grey);
  cursor: pointer;
  display: inline-grid;
  place-items: center;
}

.inbound-delete:hover:not(:disabled) {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 10%, white);
}

.inbound-delete:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.inbound-delete svg {
  width: 18px;
  height: 18px;
}

.inbound-source {
  max-width: 220px;
  overflow-wrap: anywhere;
}

.inbound-link {
  display: block;
  color: var(--color-primary);
}

.inbound-outcome {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 50%, white);
}

.inbound-outcome--answered {
  background: color-mix(in srgb, #1f9d55 18%, white);
  color: #1f7a45;
}

.inbound-outcome--missed,
.inbound-outcome--declined,
.inbound-outcome--queue_timeout,
.inbound-outcome--no_lines {
  background: color-mix(in srgb, var(--color-danger) 14%, white);
  color: var(--color-danger);
}

.inbound-tag {
  display: inline-block;
  margin-left: 6px;
  font-size: 0.75rem;
  color: var(--color-danger);
}

.inbound-tag--muted {
  color: var(--color-grey);
}

.inbound-audio {
  width: 220px;
  height: 32px;
}

.inbound-contact a {
  color: var(--color-primary);
}

.inbound-more {
  display: flex;
  justify-content: center;
  padding: 16px 0;
}
</style>
