<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Право use_orchestrator по ролям (+ ссылка на полную матрицу действий).
-->
<template>
  <div class="orch-access">
    <p class="orch-access__lead">{{ t('settings.ai.orchestrator.accessLead') }}</p>
    <p v-if="!loaded" class="orch-access__state">{{ t('common.loading') }}</p>
    <form v-else class="orch-access__form" @submit.prevent="save">
      <div class="orch-access__table-wrap">
        <table class="orch-access__table">
          <thead>
            <tr>
              <th scope="col">{{ t('settings.security.roles.actionCol') }}</th>
              <th
                v-for="role in roleKeys"
                :key="`head-${role}`"
                scope="col"
              >
                {{ t(`settings.security.roles.${role}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="orch-access__label">
                {{ actionLabel }}
              </td>
              <td
                v-for="role in roleKeys"
                :key="role"
                class="orch-access__check"
              >
                <input
                  v-model="matrix[role][perm]"
                  type="checkbox"
                  :aria-label="`${t(`settings.security.roles.${role}`)} — ${actionLabel}`"
                >
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="orch-access__actions">
        <button type="submit" class="orch-access__save" :disabled="saving">
          {{ saving ? t('common.saving') : t('common.save') }}
        </button>
        <router-link
          class="orch-access__link"
          to="/settings/security/roles?tab=actions"
        >
          {{ t('settings.ai.orchestrator.accessFullMatrix') }}
        </router-link>
      </div>
    </form>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import api from '@/api/axios';
import {
  ACTION_ROLES,
  cloneDefaultActions,
} from '@/shared/roleActionCaps.js';
import { PERMISSIONS } from '@/shared/permissions.js';
import { invalidateActionAccess } from '@/composables/useActionAccess.js';

const { t, tm } = useI18n();
const perm = PERMISSIONS.USE_ORCHESTRATOR;
const roleKeys = ACTION_ROLES;
const loaded = ref(false);
const saving = ref(false);
const matrix = reactive({
  guest: {},
  user: {},
  readonly: {},
  editor: {},
});

const actionLabel = computed(() => {
  const map = tm('settings.security.roles.actions');
  if (map && typeof map === 'object' && typeof map[perm] === 'string' && map[perm]) {
    return map[perm];
  }
  return perm;
});

async function load() {
  loaded.value = false;
  try {
    const { data } = await api.get('/settings/role-action-capabilities', {
      headers: { 'Cache-Control': 'no-store' },
    });
    if (!data?.success || !data.data) throw new Error('load failed');
    for (const role of roleKeys) {
      matrix[role] = { ...(data.data[role] || cloneDefaultActions(role)) };
    }
    loaded.value = true;
  } catch (e) {
    console.error('[OrchestratorAccessPane] load', e);
    ElMessage.error(t('settings.security.roles.loadFailed'));
  }
}

async function save() {
  if (!loaded.value || saving.value) return;
  saving.value = true;
  try {
    const { data } = await api.put('/settings/role-action-capabilities', {
      guest: { ...matrix.guest },
      user: { ...matrix.user },
      readonly: { ...matrix.readonly },
      editor: { ...matrix.editor },
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
    if (!data?.success) throw new Error(data?.error || 'save failed');
    for (const role of roleKeys) {
      matrix[role] = { ...data.data[role] };
    }
    invalidateActionAccess();
    ElMessage.success(t('settings.security.roles.saved'));
  } catch (e) {
    console.error('[OrchestratorAccessPane] save', e);
    ElMessage.error(t('settings.security.roles.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.orch-access__lead {
  margin: 0 0 1.1rem;
  color: var(--color-text-light, #6b7280);
  line-height: 1.45;
}

.orch-access__state {
  color: #888;
}

.orch-access__form {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
}

.orch-access__table-wrap {
  overflow-x: auto;
  border: 1px solid #e9ecef;
  border-radius: 12px;
  background: #fff;
}

.orch-access__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.92rem;
}

.orch-access__table th,
.orch-access__table td {
  padding: 0.55rem 0.75rem;
  border-bottom: 1px solid #f1f5f9;
  text-align: left;
  vertical-align: middle;
}

.orch-access__table th {
  background: #f8fafc;
  font-weight: 600;
  color: #334155;
}

.orch-access__label {
  color: #334155;
  line-height: 1.35;
}

.orch-access__check {
  text-align: center;
  width: 5.5rem;
}

.orch-access__check input {
  width: 16px;
  height: 16px;
}

.orch-access__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.85rem;
}

.orch-access__save {
  padding: 0.65rem 1.4rem;
  border: none;
  border-radius: 8px;
  background: var(--color-primary, #1a365d);
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}

.orch-access__save:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.orch-access__link {
  color: var(--color-primary, #1a365d);
  font-size: 0.92rem;
}
</style>
