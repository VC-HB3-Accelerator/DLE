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
  <div class="broadcast-section">
    <div class="broadcast-section-header">
      <h1>{{ t('contacts.broadcast.analytics.title') }}</h1>
      <p>{{ t('contacts.broadcast.analytics.description') }}</p>
      <p v-if="filterCampaignsCount" class="filter-hint">
        {{ t('contacts.broadcast.analytics.filteredByCampaigns', { count: filterCampaignsCount }) }}
      </p>
      <p v-else-if="filterIdsCount" class="filter-hint">
        {{ t('contacts.broadcast.analytics.filteredBySelection', { count: filterIdsCount }) }}
      </p>
    </div>

    <div class="analytics-toolbar">
      <el-button :loading="loading" @click="loadAnalytics">{{ t('common.refresh') }}</el-button>
    </div>

    <div v-loading="loading" class="analytics-grid">
      <el-card class="stat-card" shadow="never">
        <div class="stat-value">{{ totals.campaigns }}</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.campaigns') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value success">{{ totals.success }}</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.successful') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value danger">{{ totals.errors }}</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.failed') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value warning">{{ totals.bounces }}</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.bounces') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value">{{ totals.successRate }}%</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.successRate') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value">{{ emailOpens.openRate }}%</div>
        <div class="stat-sub">{{ emailOpens.openedEmails }}/{{ emailOpens.trackedEmails }}</div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.openRate') }}</div>
      </el-card>
      <el-card class="stat-card" shadow="never">
        <div class="stat-value">{{ emailOpens.clickRate || 0 }}%</div>
        <div class="stat-sub">
          {{ emailOpens.clickedEmails || 0 }}/{{ emailOpens.openedEmails || 0 }}
        </div>
        <div class="stat-label">{{ t('contacts.broadcast.analytics.clickRate') }}</div>
      </el-card>
    </div>

    <div class="analytics-panels">
      <el-card class="panel-card" shadow="never">
        <template #header>{{ t('contacts.broadcast.analytics.byChannel') }}</template>
        <el-table v-if="byChannel.length" :data="byChannel" size="small">
          <el-table-column prop="channel" :label="t('contacts.broadcast.analytics.channel')" />
          <el-table-column prop="total" :label="t('contacts.broadcast.analytics.attempts')" width="100" align="center" />
          <el-table-column prop="success_count" :label="t('contacts.broadcast.analytics.successful')" width="100" align="center" />
          <el-table-column prop="error_count" :label="t('common.errors')" width="90" align="center" />
          <el-table-column prop="bounce_count" :label="t('contacts.broadcast.analytics.bounces')" width="90" align="center" />
        </el-table>
        <p v-else class="empty-state">{{ t('contacts.broadcast.analytics.noChannelData') }}</p>
      </el-card>
    </div>

    <el-card class="panel-card recent-card" shadow="never">
      <template #header>{{ t('contacts.broadcast.analytics.recentCampaigns') }}</template>
      <el-table v-if="recentCampaigns.length" :data="recentCampaigns" size="small">
        <el-table-column prop="started_at" :label="t('contacts.broadcast.history.date')" min-width="150">
          <template #default="{ row }">
            {{ formatTime(row.started_at) }}
          </template>
        </el-table-column>
        <el-table-column prop="subject" :label="t('contacts.broadcast.subject')" min-width="200" show-overflow-tooltip />
        <el-table-column :label="t('contacts.broadcast.history.recipients')" width="120" align="center">
          <template #default="{ row }">
            {{ row.success_count }}/{{ row.planned_recipients }}
          </template>
        </el-table-column>
        <el-table-column prop="error_count" :label="t('common.errors')" width="90" align="center" />
        <el-table-column prop="bounce_count" :label="t('contacts.broadcast.analytics.bounces')" width="90" align="center" />
        <el-table-column :label="t('contacts.broadcast.analytics.opens')" width="100" align="center">
          <template #default="{ row }">
            {{ row.opened_emails || 0 }}/{{ row.tracked_emails || 0 }}
          </template>
        </el-table-column>
        <el-table-column :label="t('contacts.broadcast.analytics.clicks')" width="100" align="center">
          <template #default="{ row }">
            {{ row.clicked_emails || 0 }}/{{ row.opened_emails || 0 }}
          </template>
        </el-table-column>
      </el-table>
      <p v-else class="empty-state">{{ t('contacts.broadcast.analytics.noRecentData') }}</p>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import messagesService from '@/services/messagesService.js';
import { formatTime } from '@/utils/helpers.js';

const { t } = useI18n();
const route = useRoute();

const loading = ref(false);
const filterIdsCount = ref(0);
const filterCampaignsCount = ref(0);

const selectionCampaignIds = computed(() => String(
  route.query.campaignIds || route.query.campaign_ids || ''
).trim());
const selectionIds = computed(() => String(route.query.ids || '').trim());
const totals = reactive({
  campaigns: 0,
  success: 0,
  errors: 0,
  bounces: 0,
  planned: 0,
  skipped: 0,
  successRate: 0
});
const emailOpens = reactive({
  trackedEmails: 0,
  openedEmails: 0,
  totalOpens: 0,
  openRate: 0,
  clickedEmails: 0,
  totalClicks: 0,
  clickRate: 0
});
const byChannel = ref([]);
const recentCampaigns = ref([]);
let loadSeq = 0;

async function loadAnalytics() {
  const seq = ++loadSeq;
  const campaignIds = selectionCampaignIds.value;
  const ids = campaignIds ? '' : selectionIds.value;
  loading.value = true;
  try {
    const data = await messagesService.getBroadcastAnalytics({ campaignIds, ids });
    if (seq !== loadSeq) return;
    const analytics = data.analytics || {};
    Object.assign(totals, analytics.totals || {});
    Object.assign(emailOpens, analytics.emailOpens || {});
    byChannel.value = analytics.byChannel || [];
    recentCampaigns.value = analytics.recentCampaigns || [];
    filterCampaignsCount.value = Number(analytics.campaignIdsCount || 0);
    filterIdsCount.value = Number(analytics.recipientIdsCount || 0);
  } catch (error) {
    if (seq !== loadSeq) return;
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.analytics.loadError'));
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

onMounted(loadAnalytics);

// Тот же компонент при смене ?campaignIds= / ?ids= — иначе цифры остаются от прошлого фильтра
watch(
  () => [selectionCampaignIds.value, selectionIds.value],
  () => {
    loadAnalytics();
  }
);
</script>

<style scoped>
.broadcast-section-header h1 {
  margin: 0 0 8px;
  font-size: 1.8rem;
}

.broadcast-section-header p {
  margin: 0 0 20px;
  color: var(--color-text-light);
}

.filter-hint {
  margin-top: -12px !important;
  font-size: 0.9rem;
}

.analytics-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.analytics-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.stat-card {
  border-radius: var(--block-radius);
  text-align: center;
}

.stat-value {
  font-size: 1.8rem;
  font-weight: 700;
  color: var(--color-text);
}

.stat-value.success {
  color: var(--color-primary);
}

.stat-value.danger {
  color: var(--color-danger);
}

.stat-value.warning {
  color: var(--color-warning);
}

.stat-sub {
  margin-top: 2px;
  font-size: 0.95rem;
  color: var(--color-text);
}

.stat-label {
  margin-top: 6px;
  color: var(--color-text-light);
}

.analytics-panels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 16px;
}

.panel-card,
.recent-card {
  border-radius: var(--block-radius);
}

.empty-state {
  margin: 0;
  color: var(--color-text-light);
  text-align: center;
  padding: 12px 0;
}

@media (max-width: 768px) {
  .analytics-grid {
    grid-template-columns: 1fr;
  }

  .analytics-panels {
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
