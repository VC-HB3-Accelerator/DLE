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
      <h1>{{ t('contacts.broadcast.history.title') }}</h1>
      <p>{{ t('contacts.broadcast.history.description') }}</p>
    </div>

    <div class="history-toolbar">
      <div class="history-filters">
        <el-date-picker
          v-model="filterDateFrom"
          type="date"
          :placeholder="t('contacts.broadcast.history.dateFrom')"
          clearable
          class="history-filter-field"
          @change="onDateFilterChange"
        />
        <el-date-picker
          v-model="filterDateTo"
          type="date"
          :placeholder="t('contacts.broadcast.history.dateTo')"
          clearable
          class="history-filter-field"
          @change="onDateFilterChange"
        />
      </div>
      <div class="history-toolbar-actions">
        <el-button
          type="danger"
          :disabled="!selectedIds.length || deleting"
          :loading="deleting"
          @click="deleteSelected"
        >
          {{ t('contacts.broadcast.history.deleteSelected', { count: selectedIds.length }) }}
        </el-button>
        <el-button :loading="loading" @click="loadHistory">{{ t('common.refresh') }}</el-button>
      </div>
    </div>

    <el-card v-loading="loading" class="history-card" shadow="never">
      <el-table
        v-if="campaigns.length"
        ref="tableRef"
        :data="campaigns"
        row-key="id"
        class="history-table"
        @selection-change="handleSelectionChange"
        @select-all="handleSelectAll"
        @row-click="openCampaignPage"
      >
        <el-table-column type="selection" width="48" reserve-selection />
        <el-table-column prop="started_at" :label="t('contacts.broadcast.history.date')" min-width="160">
          <template #default="{ row }">
            {{ formatTime(row.started_at) }}
          </template>
        </el-table-column>
        <el-table-column prop="subject" :label="t('contacts.broadcast.subject')" min-width="220" show-overflow-tooltip />
        <el-table-column :label="t('contacts.broadcast.history.recipients')" width="120" align="center">
          <template #default="{ row }">
            {{ row.success_count }}/{{ row.planned_recipients }}
          </template>
        </el-table-column>
        <el-table-column prop="error_count" :label="t('common.errors')" width="90" align="center" />
        <el-table-column prop="bounce_count" :label="t('contacts.broadcast.history.bounces')" width="90" align="center" />
        <el-table-column prop="skipped_count" :label="t('contacts.broadcast.history.skipped')" width="110" align="center" />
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
        <el-table-column :label="t('contacts.broadcast.history.status')" width="130">
          <template #default="{ row }">
            <el-tag :type="statusTagType(row.status)" size="small">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
      </el-table>

      <p v-else-if="!loading" class="empty-state">{{ t('contacts.broadcast.history.empty') }}</p>

      <div v-if="total > pageSize" class="history-pagination">
        <el-pagination
          v-model:current-page="currentPage"
          :page-size="pageSize"
          :total="total"
          layout="prev, pager, next"
          @current-change="() => loadHistory()"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import messagesService from '@/services/messagesService.js';
import { formatTime } from '@/utils/helpers.js';

const BROADCAST_SELECTED_CAMPAIGN_IDS_KEY = 'broadcastSelectedCampaignIds';

const { t } = useI18n();
const router = useRouter();

const loading = ref(false);
const deleting = ref(false);
const selectingAll = ref(false);
const campaigns = ref([]);
const total = ref(0);
const currentPage = ref(1);
const pageSize = 20;
const selectedIds = ref([]);
const selectedIdSet = ref(new Set());
const tableRef = ref(null);
const filterDateFrom = ref('');
const filterDateTo = ref('');
let suppressSelectionSync = false;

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
    paused: t('contacts.broadcast.history.statusPaused'),
    interrupted: t('contacts.broadcast.history.statusInterrupted')
  };
  return map[status] || status;
}

function formatDateOnly(date) {
  if (!date) return '';
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function onDateFilterChange() {
  currentPage.value = 1;
  loadHistory({ resetSelection: true });
}

function syncSelectedIds() {
  selectedIds.value = [...selectedIdSet.value];
  // Верхняя «Аналитика» в BroadcastNav читает этот ключ
  if (selectedIds.value.length) {
    sessionStorage.setItem(BROADCAST_SELECTED_CAMPAIGN_IDS_KEY, selectedIds.value.join(','));
  } else {
    sessionStorage.removeItem(BROADCAST_SELECTED_CAMPAIGN_IDS_KEY);
  }
}

function currentFilterDates() {
  return {
    dateFrom: filterDateFrom.value ? formatDateOnly(filterDateFrom.value) : '',
    dateTo: filterDateTo.value ? formatDateOnly(filterDateTo.value) : ''
  };
}

async function restorePageSelection() {
  if (!tableRef.value) return;
  suppressSelectionSync = true;
  tableRef.value.clearSelection();
  for (const row of campaigns.value) {
    if (selectedIdSet.value.has(row.id)) {
      tableRef.value.toggleRowSelection(row, true);
    }
  }
  await nextTick();
  suppressSelectionSync = false;
}

async function loadHistory({ resetSelection = false } = {}) {
  loading.value = true;
  try {
    if (resetSelection) {
      selectedIdSet.value = new Set();
      selectedIds.value = [];
    }
    const offset = (currentPage.value - 1) * pageSize;
    const params = { limit: pageSize, offset, ...currentFilterDates() };
    const data = await messagesService.getBroadcastHistory(params);
    campaigns.value = data.campaigns || [];
    total.value = data.total || 0;
    await nextTick();
    await restorePageSelection();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.history.loadError'));
  } finally {
    loading.value = false;
  }
}

function handleSelectionChange(rows) {
  if (suppressSelectionSync) return;
  const pageIds = new Set(campaigns.value.map((row) => row.id));
  for (const id of pageIds) {
    selectedIdSet.value.delete(id);
  }
  for (const row of rows) {
    selectedIdSet.value.add(row.id);
  }
  syncSelectedIds();
}

async function handleSelectAll(selection) {
  if (suppressSelectionSync) return;

  // Снятие «выбрать все» на странице
  if (!selection.length) {
    if (selectedIdSet.value.size >= total.value && total.value > pageSize) {
      selectedIdSet.value = new Set();
    } else {
      campaigns.value.forEach((row) => selectedIdSet.value.delete(row.id));
    }
    syncSelectedIds();
    return;
  }

  // Шапка «выбрать все»: берём все кампании текущего фильтра, не только страницу
  if (total.value > campaigns.value.length) {
    selectingAll.value = true;
    try {
      const data = await messagesService.getBroadcastHistoryIds(currentFilterDates());
      selectedIdSet.value = new Set(data.ids || []);
      syncSelectedIds();
      await restorePageSelection();
    } catch (error) {
      ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.history.loadError'));
      campaigns.value.forEach((row) => selectedIdSet.value.add(row.id));
      syncSelectedIds();
    } finally {
      selectingAll.value = false;
    }
    return;
  }

  campaigns.value.forEach((row) => selectedIdSet.value.add(row.id));
  syncSelectedIds();
}

function openCampaignPage(row, column) {
  if (!row?.id) return;
  // Чекбокс выбора — не открывать детали
  if (column?.type === 'selection') return;
  router.push({
    name: 'contacts-broadcast-campaign',
    params: { id: String(row.id) }
  });
}

async function deleteSelected() {
  if (!selectedIds.value.length) return;

  try {
    await ElMessageBox.confirm(
      t('contacts.broadcast.history.confirmDelete', { count: selectedIds.value.length }),
      t('contacts.confirmDeleteTitle'),
      { type: 'warning' }
    );
  } catch {
    return;
  }

  deleting.value = true;
  try {
    const deletedIds = [...selectedIds.value];
    await messagesService.deleteBroadcastCampaigns(deletedIds);
    ElMessage.success(t('contacts.broadcast.history.deleted', { count: deletedIds.length }));
    selectedIdSet.value = new Set();
    selectedIds.value = [];
    if (campaigns.value.length <= deletedIds.length && currentPage.value > 1) {
      currentPage.value -= 1;
    }
    await loadHistory({ resetSelection: true });
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.broadcast.history.deleteError'));
  } finally {
    deleting.value = false;
  }
}

onMounted(() => loadHistory({ resetSelection: true }));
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

.history-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.history-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.history-filter-field {
  width: 180px;
}

.history-toolbar-actions {
  display: flex;
  gap: 12px;
  margin-left: auto;
}

.history-card {
  border-radius: var(--block-radius);
}

.history-table {
  width: 100%;
  cursor: pointer;
}

.empty-state {
  margin: 0;
  color: var(--color-text-light);
  text-align: center;
  padding: 24px 0;
}

.history-pagination {
  display: flex;
  justify-content: center;
  margin-top: 16px;
}

@media (max-width: 768px) {
  .history-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .history-toolbar-actions {
    margin-left: 0;
  }
}
</style>
