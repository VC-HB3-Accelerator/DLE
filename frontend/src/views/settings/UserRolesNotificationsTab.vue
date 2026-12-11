<!-- Каналы уведомлений о событиях веб-чата по системным ролям. -->
<template>
  <div class="notifications-tab">
    <p class="tab-lead">{{ t('settings.security.roles.notificationsLead') }}</p>
    <p v-if="!loaded" class="page-state">{{ t('common.loading') }}</p>
    <form v-else class="roles-form" @submit.prevent="saveMatrix">
      <section v-for="role in roleKeys" :key="role" class="role-card">
        <h3>{{ t(`settings.security.roles.${role}`) }}</h3>
        <div class="events-table-wrap">
          <table class="events-table">
            <thead>
              <tr>
                <th>{{ t('settings.security.roles.notificationEvent') }}</th>
                <th v-for="channel in channelKeys" :key="channel">
                  {{ t(`settings.security.roles.notificationChannels.${channel}`) }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="eventKey in eventKeys" :key="eventKey">
                <td>{{ t(`settings.security.roles.notificationEvents.${eventKey}`) }}</td>
                <td v-for="channel in channelKeys" :key="channel" class="check-cell">
                  <input
                    v-model="matrix[role][eventKey][channel]"
                    type="checkbox"
                    :disabled="channel === 'web'"
                    :aria-label="`${t(`settings.security.roles.${role}`)} — ${eventKey} — ${channel}`"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <button type="submit" class="save-btn" :disabled="saving">
        {{ saving ? t('common.saving') : t('common.save') }}
      </button>
    </form>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import api from '@/api/axios';
import {
  NOTIFICATION_ROLES,
  NOTIFICATION_EVENT_KEYS,
  NOTIFICATION_CHANNEL_KEYS,
  cloneDefaultNotifications,
  normalizeNotificationsMap,
} from '@/shared/roleNotificationCaps.js';

const { t } = useI18n();
const loaded = ref(false);
const saving = ref(false);
const roleKeys = NOTIFICATION_ROLES;
const eventKeys = NOTIFICATION_EVENT_KEYS;
const channelKeys = NOTIFICATION_CHANNEL_KEYS;
const matrix = reactive(Object.fromEntries(roleKeys.map((role) => [
  role,
  cloneDefaultNotifications(role),
])));

async function loadMatrix() {
  loaded.value = false;
  try {
    const { data } = await api.get('/settings/role-notification-capabilities', {
      headers: { 'Cache-Control': 'no-store' },
    });
    if (!data?.success || !data.data) throw new Error('load failed');
    for (const role of roleKeys) {
      matrix[role] = normalizeNotificationsMap(data.data[role], role);
    }
    loaded.value = true;
  } catch (error) {
    console.error('[UserRolesNotificationsTab] load failed', error);
    ElMessage.error(t('settings.security.roles.loadFailed'));
  }
}

async function saveMatrix() {
  if (!loaded.value || saving.value) return;
  saving.value = true;
  try {
    const payload = JSON.parse(JSON.stringify(matrix));
    const { data } = await api.put('/settings/role-notification-capabilities', payload, {
      headers: { 'Cache-Control': 'no-store' },
    });
    if (!data?.success || !data.data) throw new Error(data?.error || 'save failed');
    for (const role of roleKeys) matrix[role] = normalizeNotificationsMap(data.data[role], role);
    ElMessage.success(t('settings.security.roles.saved'));
  } catch (error) {
    console.error('[UserRolesNotificationsTab] save failed', error);
    ElMessage.error(t('settings.security.roles.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(loadMatrix);
</script>

<style scoped>
.tab-lead {
  margin: 0 0 1.25rem;
  color: #666;
  line-height: 1.5;
}

.page-state {
  color: #888;
}

.roles-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 1rem;
}

.role-card {
  overflow: hidden;
  border: 1px solid #e9ecef;
  border-radius: 12px;
  background: #fff;
}

.role-card h3 {
  margin: 0;
  padding: 0.8rem 1rem;
  background: #f8fafc;
  color: #334155;
  font-size: 1rem;
}

.events-table-wrap {
  overflow-x: auto;
}

.events-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}

.events-table th,
.events-table td {
  padding: 0.65rem 0.55rem;
  border-top: 1px solid #f1f5f9;
  text-align: left;
}

.events-table th {
  color: #64748b;
  font-weight: 600;
}

.check-cell {
  width: 3.5rem;
  text-align: center;
}

.check-cell input {
  width: 16px;
  height: 16px;
}

.save-btn {
  grid-column: 1 / -1;
  justify-self: start;
  padding: 0.65rem 1.4rem;
  border: none;
  border-radius: 8px;
  background: var(--color-primary, #1a365d);
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}

.save-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
