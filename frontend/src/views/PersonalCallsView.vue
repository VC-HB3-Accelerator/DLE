<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Inbox «Личные звонки»: запланированные 1:1 и мульти (TZ_CALL_SYSTEM).
-->

<template>
  <BaseLayout>
    <div class="personal-calls-header page-with-close">
      <PageCloseButton :fallback="{ name: 'crm' }" />
      <span>{{ t('contacts.personalCalls') }}</span>
      <span v-if="calls.length > 0" class="badge">{{ calls.length }}</span>
    </div>

    <nav class="personal-calls-tabs" :aria-label="t('contacts.personalCalls')">
      <router-link :to="{ name: 'inbound-calls' }" class="personal-calls-tab">
        {{ t('inboundCalls.journal.title') }}
      </router-link>
      <router-link :to="{ name: 'personal-calls' }" class="personal-calls-tab is-active">
        {{ t('contacts.personalCalls') }}
      </router-link>
    </nav>

    <div v-if="isLoading" class="loading-container">
      <div class="loading">{{ t('contacts.calls.loading') }}</div>
    </div>

    <div v-else-if="calls.length === 0" class="empty-state">
      <p>{{ t('contacts.calls.empty') }}</p>
    </div>

    <div v-else class="calls-list">
      <div
        v-for="call in calls"
        :key="call.id"
        class="call-item"
      >
        <div class="call-info">
          <div class="call-title">{{ callTitle(call) }}</div>
          <div class="call-meta">
            <span class="call-kind">{{ kindLabel(call) }}</span>
            <span v-if="call.scheduled_at">{{ formatDate(call.scheduled_at) }}</span>
            <span>{{ t(`contacts.conference.status.${call.status}`) }}</span>
          </div>
        </div>
        <div class="call-actions">
          <el-button
            v-if="canAcceptCall(call)"
            type="success"
            size="small"
            :loading="actingId === call.id"
            @click="acceptCall(call)"
          >
            {{ t('contacts.calls.accept') }}
          </el-button>
          <el-button
            v-if="canDeclineCall(call)"
            type="danger"
            plain
            size="small"
            :loading="actingId === call.id"
            @click="declineCall(call)"
          >
            {{ t('contacts.calls.decline') }}
          </el-button>
          <el-button
            v-if="canEditCall(call)"
            size="small"
            @click="editCall(call)"
          >
            {{ t('contacts.calls.edit') }}
          </el-button>
          <el-button
            v-if="canCancelCall(call)"
            type="danger"
            plain
            size="small"
            :loading="actingId === call.id"
            @click="cancelCall(call)"
          >
            {{ t('contacts.calls.cancel') }}
          </el-button>
          <el-button
            v-if="canEndCall(call)"
            type="danger"
            plain
            size="small"
            :loading="actingId === call.id"
            @click="endCall(call)"
          >
            {{ t('contacts.calls.end') }}
          </el-button>
          <div v-if="canOpenCall(call)" class="call-start">
            <el-button
              type="primary"
              size="small"
              :loading="joiningId === call.id"
              :disabled="requiresCallConsent(call) && !callConsent[call.id]"
              @click="openCall(call)"
            >
              {{ call.status === 'live'
                ? t('contacts.conference.actions.connect')
                : t('contacts.calls.open') }}
            </el-button>
            <label v-if="requiresCallConsent(call)" class="call-consent">
              <input v-model="callConsent[call.id]" type="checkbox" />
              <span>{{ t('auth.consent.prefix') }}</span>
              <a :href="privacyDocsUrl" target="_blank" rel="noopener noreferrer" @click.stop>
                {{ t('auth.consent.link') }}
              </a>
            </label>
          </div>
        </div>
      </div>
    </div>

    <el-dialog
      v-model="editOpen"
      :title="t('contacts.calls.editTitle')"
      width="420px"
      destroy-on-close
      @closed="resetEditForm"
    >
      <el-form label-position="top" @submit.prevent>
        <el-form-item :label="t('contacts.conference.settings.titleField')">
          <el-input
            v-model="editForm.title"
            maxlength="200"
            :placeholder="t('contacts.conference.settings.titlePlaceholder')"
          />
        </el-form-item>
        <el-form-item :label="t('contacts.conference.settings.scheduledAt')">
          <el-date-picker
            v-model="editForm.scheduled_at"
            type="datetime"
            :placeholder="t('contacts.conference.settings.scheduledAtPlaceholder')"
            :disabled-date="disablePastDate"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editOpen = false">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="editSaving" :disabled="!editForm.scheduled_at" @click="saveHostEdit">
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>
  </BaseLayout>
</template>

<script setup>
import { reactive, ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import BaseLayout from '@/components/BaseLayout.vue';
import PageCloseButton from '@/components/PageCloseButton.vue';
import conferenceService from '@/services/conferenceService';
import websocketServiceModule from '@/services/websocketService';
import { usePermissions } from '@/composables/usePermissions';
import { getPrivacyDocsUrl } from '@/constants/publishedDocs';

const { t, locale } = useI18n();
const router = useRouter();
const { isEditor } = usePermissions();
const { websocketService } = websocketServiceModule;

const isLoading = ref(true);
const calls = ref([]);
const joiningId = ref(null);
const actingId = ref(null);
const editOpen = ref(false);
const editSaving = ref(false);
const editCallId = ref(null);
const callConsent = reactive({});
const privacyDocsUrl = getPrivacyDocsUrl();
const editForm = reactive({
  title: '',
  scheduled_at: null,
});
let reloadTimer = null;

function callTitle(call) {
  if (call.kind === 'multi') {
    return call.title || t('contacts.conference.live.untitled');
  }
  return call.peer_name || call.title || t('contacts.calls.oneToOne');
}

function kindLabel(call) {
  if (call.kind === 'multi') {
    return t('contacts.calls.kindMulti', { count: call.participant_count || 0 });
  }
  return t('contacts.calls.kindOneToOne');
}

function formatDate(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(locale.value === 'en' ? 'en-US' : 'ru-RU');
  } catch {
    return String(value);
  }
}

function disablePastDate(date) {
  if (!date) return false;
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return start.getTime() < today.getTime();
}

async function loadCalls() {
  isLoading.value = true;
  try {
    const data = await conferenceService.listMyUpcomingCalls();
    calls.value = data.calls || [];
  } catch (e) {
    calls.value = [];
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.loadError'));
  } finally {
    isLoading.value = false;
  }
}

function scheduleReload() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => loadCalls(), 150);
}

function isPeer(call) {
  return call && call.my_role !== 'host';
}

function canAcceptCall(call) {
  return isPeer(call) && call.status === 'pending_confirm';
}

function canDeclineCall(call) {
  return isPeer(call) && ['pending_confirm', 'scheduled'].includes(call.status);
}

function canOpenCall(call) {
  return call && call.status !== 'pending_confirm';
}

function requiresCallConsent(call) {
  return Boolean(call && !isEditor.value && isPeer(call));
}

function canEditCall(call) {
  if (!call || call.my_role !== 'host') return false;
  return ['draft', 'pending_confirm', 'scheduled'].includes(call.status);
}

function canCancelCall(call) {
  if (!call || call.my_role !== 'host') return false;
  return ['draft', 'pending_confirm', 'scheduled'].includes(call.status);
}

function canEndCall(call) {
  return Boolean(call && call.my_role === 'host' && call.status === 'live');
}

async function acceptCall(call) {
  if (!canAcceptCall(call) || actingId.value) return;
  actingId.value = call.id;
  try {
    await conferenceService.acceptCall(call.id);
    ElMessage.success(t('contacts.calls.accepted'));
    await loadCalls();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.acceptError'));
  } finally {
    actingId.value = null;
  }
}

async function declineCall(call) {
  if (!canDeclineCall(call) || actingId.value) return;
  actingId.value = call.id;
  try {
    await conferenceService.declineCall(call.id);
    ElMessage.success(t('contacts.calls.declined'));
    await loadCalls();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.declineError'));
  } finally {
    actingId.value = null;
  }
}

async function cancelCall(call) {
  if (!canCancelCall(call) || actingId.value) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.calls.cancelConfirm'),
      t('contacts.calls.cancel'),
      {
        type: 'warning',
        confirmButtonText: t('contacts.calls.cancelConfirmBtn'),
        cancelButtonText: t('common.cancel')
      }
    );
  } catch {
    return;
  }
  actingId.value = call.id;
  try {
    await conferenceService.cancelCall(call.id);
    ElMessage.success(t('contacts.calls.cancelled'));
    await loadCalls();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.cancelError'));
  } finally {
    actingId.value = null;
  }
}

async function endCall(call) {
  if (!canEndCall(call) || actingId.value) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.calls.endConfirm'),
      t('contacts.calls.end'),
      {
        type: 'warning',
        confirmButtonText: t('contacts.calls.endConfirmBtn'),
        cancelButtonText: t('common.cancel')
      }
    );
  } catch {
    return;
  }
  actingId.value = call.id;
  try {
    await conferenceService.endSession(call.id);
    ElMessage.success(t('contacts.calls.ended'));
    await loadCalls();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.endError'));
  } finally {
    actingId.value = null;
  }
}

function openHostEditDialog(call) {
  editCallId.value = call.id;
  editForm.title = call.title || '';
  editForm.scheduled_at = call.scheduled_at ? new Date(call.scheduled_at) : null;
  editOpen.value = true;
}

function resetEditForm() {
  editCallId.value = null;
  editForm.title = '';
  editForm.scheduled_at = null;
  editSaving.value = false;
}

function editCall(call) {
  if (!canEditCall(call)) return;
  // Юзер/читатель — диалог название/время (без editorOnly-формы).
  if (!isEditor.value) {
    openHostEditDialog(call);
    return;
  }
  if (call.is_multi || call.kind === 'multi') {
    router.push({
      name: 'hub-conference',
      params: { sessionId: String(call.id) },
    });
    return;
  }
  const contactId = call.contact_user_id;
  if (!contactId) {
    openHostEditDialog(call);
    return;
  }
  router.push({
    name: 'contact-conference-create',
    params: { id: String(contactId) },
    query: { sessionId: String(call.id) },
  });
}

async function saveHostEdit() {
  if (!editCallId.value || !editForm.scheduled_at) return;
  const ts = new Date(editForm.scheduled_at).getTime();
  if (Number.isNaN(ts) || ts <= Date.now()) {
    ElMessage.warning(t('contacts.conference.settings.cannotCreateInPast'));
    return;
  }
  editSaving.value = true;
  try {
    await conferenceService.updateSessionSettings(editCallId.value, {
      title: editForm.title,
      scheduled_at: new Date(editForm.scheduled_at).toISOString(),
      schedule: true,
    });
    ElMessage.success(t('contacts.calls.editSaved'));
    editOpen.value = false;
    await loadCalls();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.editError'));
  } finally {
    editSaving.value = false;
  }
}

async function openCall(call) {
  if (!canOpenCall(call)) {
    ElMessage.warning(t('contacts.calls.waitPeerConfirm'));
    return;
  }
  if (requiresCallConsent(call) && !callConsent[call.id]) {
    ElMessage.warning(t('auth.consent.required'));
    return;
  }
  joiningId.value = call.id;
  try {
    if (call.my_role === 'host' || call.status === 'draft' || call.status === 'scheduled') {
      if (call.status === 'draft' || call.status === 'scheduled') {
        try {
          await conferenceService.startSession(call.id);
        } catch (_) {
          /* уже live или нет прав start — пробуем join/live */
        }
      }
      if (call.is_multi || call.kind === 'multi') {
        await router.push({
          name: 'hub-conference-live',
          params: { sessionId: String(call.id) }
        });
        return;
      }
      // Не contact-conference-live: у роли user чужая карточка режется матрицей → /
      await router.push({
        name: 'conference-participant-live',
        params: { sessionId: String(call.id) }
      });
      return;
    }

    const data = await conferenceService.joinSession(call.id, {
      policy_accepted: requiresCallConsent(call)
    });
    await router.push({
      name: 'conference-participant-live',
      params: { sessionId: String(data.session.id) }
    });
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.calls.openError'));
  } finally {
    joiningId.value = null;
  }
}

onMounted(() => {
  loadCalls();
  websocketService?.on?.('contacts-updated', scheduleReload);
  websocketService?.on?.('messages-updated', scheduleReload);
});

onUnmounted(() => {
  if (reloadTimer) clearTimeout(reloadTimer);
  websocketService?.off?.('contacts-updated', scheduleReload);
  websocketService?.off?.('messages-updated', scheduleReload);
});
</script>

<style scoped>
.personal-calls-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
  font-size: var(--font-size-lg);
  font-weight: 600;
}

.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  padding: 0 6px;
  border-radius: var(--block-radius);
  background: var(--color-primary);
  color: var(--color-white);
  font-size: var(--font-size-sm);
}

.personal-calls-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 45%, white);
}

.personal-calls-tab {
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

.personal-calls-tab:hover,
.personal-calls-tab.router-link-active,
.personal-calls-tab.is-active {
  background: var(--color-white);
  color: var(--color-text);
  box-shadow: 0 1px 3px color-mix(in srgb, #000 12%, transparent);
}

.loading-container,
.empty-state {
  padding: 24px 0;
  color: var(--color-grey);
}

.calls-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.call-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
}

.call-title {
  font-weight: 600;
  margin-bottom: 4px;
}

.call-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
}

.call-kind {
  color: var(--color-primary);
}

.call-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}

.call-start {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.call-consent {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-grey);
  font-size: 0.8rem;
  line-height: 1.3;
}

.call-consent input {
  margin: 0;
}

.call-consent a {
  color: var(--color-primary);
  text-decoration: underline;
}

@media (max-width: 768px) {
  .call-item {
    flex-direction: column;
    align-items: stretch;
  }

  .call-start {
    align-items: stretch;
  }
}
</style>
