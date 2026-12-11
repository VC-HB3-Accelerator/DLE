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
  <div class="campaign-detail" v-loading="loading">
    <div class="detail-header">
      <el-button text class="back-link" @click="goBack">
        ← {{ t('contacts.broadcast.history.backToHistory') }}
      </el-button>
      <h1>{{ t('contacts.broadcast.history.detailsTitle') }}</h1>
      <p v-if="campaign" class="detail-subtitle">#{{ campaign.id }} · {{ statusLabel(campaign.status) }}</p>
    </div>

    <p v-if="!loading && !campaign" class="empty-state">
      {{ t('contacts.broadcast.history.detailsError') }}
    </p>

    <template v-else-if="campaign">
      <div
        v-if="['in_progress', 'paused', 'queued'].includes(campaign.status)"
        class="detail-actions"
      >
        <el-button
          v-if="campaign.status === 'in_progress'"
          :disabled="actionLoading"
          @click="pauseCampaign"
        >
          {{ t('contacts.broadcast.pause') }}
        </el-button>
        <el-button
          v-if="['paused', 'queued'].includes(campaign.status)"
          type="primary"
          :disabled="actionLoading"
          :loading="actionLoading"
          @click="resumeCampaign"
        >
          {{ t('contacts.broadcast.resume') }}
        </el-button>
        <el-button
          type="danger"
          :disabled="actionLoading"
          @click="stopCampaign"
        >
          {{ t('contacts.broadcast.stop') }}
        </el-button>
      </div>

      <el-card class="detail-card" shadow="never">
        <p><strong>{{ t('contacts.broadcast.subject') }}:</strong> {{ campaign.subject }}</p>
        <p><strong>{{ t('contacts.broadcast.history.date') }}:</strong> {{ formatTime(campaign.started_at) }}</p>
        <p>
          <strong>{{ t('contacts.broadcast.history.recipients') }}:</strong>
          {{ campaign.success_count }}/{{ campaign.planned_recipients }}
        </p>
        <p>
          <strong>{{ t('contacts.broadcast.history.status') }}:</strong>
          <el-tag :type="statusTagType(campaign.status)" size="small">
            {{ statusLabel(campaign.status) }}
          </el-tag>
        </p>
        <p v-if="campaign.bounce_count">
          <strong>{{ t('contacts.broadcast.history.bounces') }}:</strong> {{ campaign.bounce_count }}
        </p>
        <p v-if="emailOpens">
          <strong>{{ t('contacts.broadcast.analytics.emailOpens') }}:</strong>
          {{ emailOpens.openedEmails }}/{{ emailOpens.trackedEmails }}
          ({{ emailOpens.openRate }}%)
        </p>
        <p v-if="emailOpens">
          <strong>{{ t('contacts.broadcast.analytics.clickRate') }}:</strong>
          {{ emailOpens.clickedEmails || 0 }}/{{ emailOpens.openedEmails || 0 }}
          ({{ emailOpens.clickRate || 0 }}%)
        </p>
        <p v-if="campaign.message_preview"><strong>{{ t('contacts.broadcast.message') }}:</strong></p>
        <p v-if="campaign.message_preview" class="message-preview">{{ campaign.message_preview }}</p>
      </el-card>

      <section class="detail-section">
        <div class="section-heading">
          <h2>{{ t('contacts.broadcast.history.draftsPending') }}</h2>
          <span v-if="pendingDrafts.length" class="drafts-count">
            {{ pendingDrafts.length }}
          </span>
        </div>
        <p class="section-hint">{{ t('contacts.broadcast.history.draftsPendingHint') }}</p>

        <ul v-if="pendingDrafts.length" class="drafts-list">
          <li v-for="draft in pendingDrafts" :key="draft.id || draft.recipient_user_id">
            <router-link
              class="draft-card"
              :to="contactChatTarget(draft.recipient_user_id, campaign.id)"
            >
              <div class="draft-top">
                <span class="draft-id">ID {{ draft.recipient_user_id }}</span>
                <el-tag type="warning" size="small">
                  {{ t('contacts.broadcast.drafts.statusDraft') }}
                </el-tag>
              </div>
              <div class="draft-subject">{{ draft.subject || '—' }}</div>
              <div class="draft-body">{{ bodyPreview(draft.body) }}</div>
              <div class="draft-open">{{ t('contacts.broadcast.history.openDraftEdit') }} →</div>
            </router-link>
          </li>
        </ul>
        <p v-else class="empty-state">{{ t('contacts.broadcast.history.draftsPendingEmpty') }}</p>
      </section>

      <section class="detail-section">
        <h2>{{ t('contacts.broadcast.history.events') }}</h2>
        <ul v-if="campaignEvents.length" class="events-list">
          <li v-for="event in campaignEvents" :key="event.id">
            <span class="event-time">{{ formatTime(event.created_at) }}</span>
            <span class="event-type">{{ eventLabel(event.event_type) }}</span>
            <span v-if="eventReason(event)" class="event-details">{{ eventReason(event) }}</span>
          </li>
        </ul>
        <p v-else class="empty-state">{{ t('contacts.broadcast.history.noEvents') }}</p>
      </section>

      <section class="detail-section">
        <h2>{{ t('contacts.broadcast.history.deliveries') }}</h2>
        <ul v-if="finalDeliveries.length" class="deliveries-list">
          <li v-for="delivery in finalDeliveries" :key="delivery.id">
            <div class="delivery-row">
              <router-link
                class="delivery-recipient delivery-recipient-link"
                :to="contactChatTarget(delivery.recipient_user_id, campaign.id)"
              >
                {{ formatRecipientLabel(delivery) }}
              </router-link>
              <div class="delivery-tags">
                <el-tag :type="deliveryTagType(delivery.status)" size="small">
                  {{ deliveryStatusLabel(delivery.status) }}
                </el-tag>
                <el-tag
                  v-if="delivery.open_count > 0"
                  type="info"
                  size="small"
                >
                  {{ t('contacts.broadcast.analytics.opened', { count: delivery.open_count }) }}
                </el-tag>
                <el-tag
                  v-if="delivery.click_count > 0"
                  type="success"
                  size="small"
                >
                  {{ t('contacts.broadcast.analytics.clicked', { count: delivery.click_count }) }}
                </el-tag>
              </div>
            </div>
            <p v-if="formatDeliveryError(delivery)" class="delivery-error">
              {{ formatDeliveryError(delivery) }}
            </p>
          </li>
        </ul>
        <p v-else class="empty-state">{{ t('contacts.broadcast.history.noDeliveries') }}</p>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import messagesService from '@/services/messagesService.js';
import { formatTime } from '@/utils/helpers.js';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const loading = ref(false);
const actionLoading = ref(false);
const campaign = ref(null);
const deliveries = ref([]);
const campaignEvents = ref([]);
const emailOpens = ref(null);
const pendingDrafts = ref([]);

const campaignId = computed(() => {
  const n = Number(route.params.id);
  return Number.isInteger(n) && n > 0 ? n : null;
});

const finalDeliveries = computed(() => (
  (deliveries.value || []).filter((d) => d.status !== 'draft')
));

function statusTagType(status) {
  if (status === 'completed') return 'success';
  if (status === 'in_progress') return 'warning';
  if (status === 'paused') return 'info';
  if (status === 'interrupted') return 'danger';
  if (status === 'queued') return 'info';
  return 'info';
}

function statusLabel(status) {
  const map = {
    completed: t('contacts.broadcast.history.statusCompleted'),
    in_progress: t('contacts.broadcast.history.statusInProgress'),
    queued: t('contacts.broadcast.history.statusQueued'),
    preparing: t('contacts.broadcast.history.statusPreparing'),
    ready: t('contacts.broadcast.history.statusReady'),
    paused: t('contacts.broadcast.history.statusPaused'),
    interrupted: t('contacts.broadcast.history.statusInterrupted')
  };
  return map[status] || status;
}

function eventLabel(eventType) {
  const map = {
    started: t('contacts.broadcast.history.eventStarted'),
    paused: t('contacts.broadcast.history.eventPaused'),
    resumed: t('contacts.broadcast.history.eventResumed'),
    completed: t('contacts.broadcast.history.eventCompleted'),
    interrupted: t('contacts.broadcast.history.eventInterrupted'),
    drafts_prepared: t('contacts.broadcast.history.eventDraftsPrepared')
  };
  return map[eventType] || eventType;
}

function eventReason(event) {
  const reason = event?.details?.reason;
  return reason ? String(reason) : '';
}

function formatRecipientLabel(delivery) {
  if (delivery.recipient_email) return delivery.recipient_email;
  return t('contacts.broadcast.history.recipientId', { id: delivery.recipient_user_id });
}

function contactChatTarget(userId, cid) {
  const query = {};
  const id = Number(cid);
  if (Number.isInteger(id) && id > 0) {
    query.broadcastCampaignId = String(id);
  }
  return {
    name: 'contact-details',
    params: { id: String(userId) },
    query
  };
}

function deliveryTagType(status) {
  if (status === 'sent') return 'success';
  if (status === 'bounced') return 'warning';
  return 'danger';
}

function deliveryStatusLabel(status) {
  if (status === 'sent') return t('contacts.broadcast.history.sent');
  if (status === 'bounced') return t('contacts.broadcast.history.bounced');
  return t('contacts.broadcast.history.failed');
}

function formatDeliveryError(delivery) {
  const channelErrors = Array.isArray(delivery.channel_results)
    ? delivery.channel_results
      .filter((item) => item?.status === 'error' && item?.error)
      .map((item) => `${item.channel}: ${item.error}`)
    : [];
  const parts = [delivery.error_message, ...channelErrors].filter(Boolean);
  return [...new Set(parts)].join(' — ');
}

function bodyPreview(body) {
  const text = String(body || '').trim();
  if (!text) return '—';
  return text.length > 180 ? `${text.slice(0, 180)}…` : text;
}

function goBack() {
  router.push({ name: 'contacts-broadcast-history' });
}

async function loadPage() {
  if (!campaignId.value) {
    campaign.value = null;
    return;
  }
  loading.value = true;
  try {
    const [detailsData, eventsData, draftsData] = await Promise.all([
      messagesService.getBroadcastCampaignDetails(campaignId.value),
      messagesService.getBroadcastCampaignEvents(campaignId.value, { limit: 50 }),
      messagesService.getBroadcastDrafts(campaignId.value).catch(() => ({ drafts: [] }))
    ]);
    campaign.value = detailsData.campaign || null;
    deliveries.value = detailsData.deliveries || [];
    emailOpens.value = detailsData.emailOpens || null;
    campaignEvents.value = (eventsData.events || []).map((event) => ({
      ...event,
      details: event?.details?.reason ? { reason: event.details.reason } : null
    }));
    pendingDrafts.value = (draftsData?.drafts || []).filter(
      (d) => d.status === 'draft' && String(d.body || '').trim()
    );
  } catch (error) {
    campaign.value = null;
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.history.detailsError'));
  } finally {
    loading.value = false;
  }
}

async function pauseCampaign() {
  if (!campaign.value?.id) return;
  actionLoading.value = true;
  try {
    await messagesService.pauseBroadcastCampaign(campaign.value.id);
    await loadPage();
    ElMessage.success(t('contacts.broadcast.pausedNotice'));
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.pauseError'));
  } finally {
    actionLoading.value = false;
  }
}

async function resumeCampaign() {
  if (!campaign.value?.id) return;
  actionLoading.value = true;
  try {
    await messagesService.resumeBroadcastCampaign(campaign.value.id);
    await loadPage();
    ElMessage.success(t('contacts.broadcast.resumedNotice'));
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.resumeError'));
  } finally {
    actionLoading.value = false;
  }
}

async function stopCampaign() {
  if (!campaign.value?.id) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.broadcast.confirmStop'),
      t('contacts.broadcast.stop'),
      { type: 'warning' }
    );
  } catch {
    return;
  }
  actionLoading.value = true;
  try {
    await messagesService.interruptBroadcastCampaign(campaign.value.id);
    await loadPage();
    ElMessage.info(t('contacts.broadcast.interruptedNotice'));
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.stopError'));
  } finally {
    actionLoading.value = false;
  }
}

watch(campaignId, () => {
  loadPage();
});

onMounted(loadPage);
</script>

<style scoped>
.campaign-detail {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.detail-header h1 {
  margin: 4px 0 0;
  font-size: 1.6rem;
}

.detail-subtitle {
  margin: 4px 0 0;
  color: var(--color-text-light);
}

.back-link {
  padding-left: 0;
}

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.detail-card {
  border-radius: var(--block-radius);
}

.detail-card p {
  margin: 0 0 8px;
}

.message-preview {
  white-space: pre-wrap;
  color: var(--color-text-light);
  background: var(--color-light);
  border-radius: var(--block-radius);
  padding: 12px;
}

.detail-section h2 {
  margin: 0 0 8px;
  font-size: 1.1rem;
}

.section-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drafts-count {
  color: var(--color-text-light);
  font-size: var(--font-size-sm);
}

.section-hint {
  margin: 0 0 12px;
  color: var(--color-text-light);
  font-size: var(--font-size-sm);
}

.drafts-list,
.deliveries-list,
.events-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.draft-card {
  display: block;
  padding: 12px;
  margin-bottom: 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  text-decoration: none;
  color: inherit;
  background: var(--color-white);
}

.draft-card:hover {
  border-color: var(--color-primary, #2563eb);
}

.draft-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.draft-id {
  font-weight: 600;
}

.draft-subject {
  font-weight: 600;
  margin-bottom: 4px;
}

.draft-body {
  color: var(--color-text-light);
  font-size: var(--font-size-sm);
  white-space: pre-wrap;
}

.draft-open {
  margin-top: 8px;
  color: var(--color-primary, #2563eb);
  font-size: var(--font-size-sm);
}

.events-list li {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 0;
  border-bottom: 1px solid var(--color-border);
}

.event-time {
  color: var(--color-text-light);
  font-size: var(--font-size-sm);
}

.event-type {
  font-weight: 600;
}

.event-details {
  color: var(--color-text-light);
  font-size: var(--font-size-sm);
}

.deliveries-list li {
  border-bottom: 1px solid var(--color-border);
  padding: 10px 0;
}

.delivery-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
}

.delivery-recipient {
  word-break: break-word;
}

.delivery-recipient-link {
  color: var(--color-primary, #2563eb);
  text-decoration: none;
}

.delivery-recipient-link:hover {
  text-decoration: underline;
}

.delivery-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.delivery-error {
  margin: 6px 0 0;
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

.empty-state {
  margin: 0;
  color: var(--color-text-light);
}
</style>
