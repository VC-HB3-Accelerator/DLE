<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Allowlist инструментов ведущего на инстансе (denylist в API).
-->
<template>
  <div class="orch-tools">
    <p class="orch-tools__lead">{{ t('settings.ai.orchestrator.toolsLead') }}</p>
    <p v-if="!loaded" class="orch-tools__state">{{ t('common.loading') }}</p>
    <p v-else-if="error" class="orch-tools__err">{{ error }}</p>
    <form v-else class="orch-tools__form" @submit.prevent="save">
      <div class="orch-tools__toolbar">
        <button type="button" class="orch-tools__ghost" @click="setAll(true)">
          {{ t('settings.ai.orchestrator.toolsEnableAll') }}
        </button>
        <button type="button" class="orch-tools__ghost" @click="setAll(false)">
          {{ t('settings.ai.orchestrator.toolsDisableAll') }}
        </button>
        <span class="orch-tools__count">
          {{ enabledCount }} / {{ tools.length }}
        </span>
      </div>

      <section
        v-for="group in groups"
        :key="group.id"
        class="orch-tools__group"
      >
        <h3 class="orch-tools__group-title">{{ groupLabel(group.id) }}</h3>
        <label
          v-for="tool in group.tools"
          :key="tool.id"
          class="orch-tools__row"
        >
          <input v-model="enabled[tool.id]" type="checkbox">
          <span class="orch-tools__meta">
            <strong class="orch-tools__id">{{ toolLabel(tool.id) }}</strong>
            <code class="orch-tools__code">{{ tool.id }}</code>
            <span
              class="orch-tools__badge"
              :class="`orch-tools__badge--${tool.effect}`"
            >
              {{ t(`settings.ai.orchestrator.effect.${tool.effect}`) }}
            </span>
            <span v-if="tool.permission" class="orch-tools__perm">
              {{ tool.permission }}
            </span>
            <small class="orch-tools__desc">{{ tool.description }}</small>
          </span>
        </label>
      </section>

      <button type="submit" class="orch-tools__save" :disabled="saving">
        {{ saving ? t('common.saving') : t('common.save') }}
      </button>
    </form>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { fetchOrchInstanceTools, saveOrchInstanceTools } from '@/services/mediaAgentService';

const { t, te } = useI18n();

const loaded = ref(false);
const saving = ref(false);
const error = ref('');
const tools = ref([]);
const enabled = reactive({});

const enabledCount = computed(() => tools.value.filter((tool) => enabled[tool.id]).length);

const groups = computed(() => {
  const map = new Map();
  for (const tool of tools.value) {
    const id = tool.group || 'core';
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(tool);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, list]) => ({ id, tools: list }));
});

function toolLabel(toolId) {
  const key = `content.media.agent.leadTool.${String(toolId).replace(/\./g, '_')}`;
  return te(key) ? t(key) : toolId;
}

function groupLabel(groupId) {
  const key = `settings.ai.orchestrator.toolGroups.${groupId}`;
  return te(key) ? t(key) : groupId;
}

function setAll(value) {
  for (const tool of tools.value) {
    enabled[tool.id] = value;
  }
}

function applyList(list) {
  tools.value = list || [];
  for (const key of Object.keys(enabled)) {
    delete enabled[key];
  }
  for (const tool of tools.value) {
    enabled[tool.id] = tool.enabled !== false;
  }
}

async function load() {
  loaded.value = false;
  error.value = '';
  try {
    const data = await fetchOrchInstanceTools();
    if (!data?.success) throw new Error(data?.error || 'load failed');
    applyList(data.tools);
    loaded.value = true;
  } catch (e) {
    error.value = e.response?.data?.error || e.message || t('settings.ai.orchestrator.toolsLoadError');
  }
}

async function save() {
  if (!loaded.value || saving.value) return;
  saving.value = true;
  try {
    const payload = {};
    for (const tool of tools.value) {
      payload[tool.id] = Boolean(enabled[tool.id]);
    }
    const data = await saveOrchInstanceTools({ enabled: payload });
    if (!data?.success) throw new Error(data?.error || 'save failed');
    applyList(data.tools);
    ElMessage.success(t('settings.ai.orchestrator.toolsSaved'));
  } catch (e) {
    ElMessage.error(e.response?.data?.error || e.message || t('settings.ai.orchestrator.toolsSaveError'));
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.orch-tools__lead {
  margin: 0 0 1rem;
  color: var(--color-text-light, #6b7280);
  line-height: 1.45;
}

.orch-tools__state,
.orch-tools__err {
  color: #888;
}

.orch-tools__err {
  color: #b91c1c;
}

.orch-tools__form {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
}

.orch-tools__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.orch-tools__count {
  margin-left: auto;
  font-size: 0.9rem;
  color: #64748b;
}

.orch-tools__ghost {
  border: 1px solid var(--color-border, #e5e7eb);
  background: #fff;
  border-radius: 8px;
  padding: 0.4rem 0.75rem;
  cursor: pointer;
  font-size: 0.9rem;
}

.orch-tools__group {
  border: 1px solid #e9ecef;
  border-radius: 12px;
  background: #fff;
  padding: 0.75rem 1rem 0.35rem;
}

.orch-tools__group-title {
  margin: 0 0 0.55rem;
  font-size: 0.95rem;
  color: var(--color-primary, #1a365d);
}

.orch-tools__row {
  display: flex;
  gap: 0.65rem;
  align-items: flex-start;
  padding: 0.45rem 0;
  border-top: 1px solid #f1f5f9;
  cursor: pointer;
}

.orch-tools__row input {
  margin-top: 0.2rem;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.orch-tools__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.35rem 0.55rem;
  min-width: 0;
}

.orch-tools__id {
  font-size: 0.95rem;
  color: #1e293b;
}

.orch-tools__code {
  font-size: 0.78rem;
  color: #64748b;
  background: #f8fafc;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
}

.orch-tools__badge {
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  padding: 0.12rem 0.4rem;
  border-radius: 4px;
  background: #e2e8f0;
  color: #334155;
}

.orch-tools__badge--read {
  background: #e0f2fe;
  color: #075985;
}

.orch-tools__badge--temp {
  background: #fef3c7;
  color: #92400e;
}

.orch-tools__badge--approve {
  background: #fee2e2;
  color: #991b1b;
}

.orch-tools__perm {
  font-size: 0.75rem;
  color: #64748b;
}

.orch-tools__desc {
  flex-basis: 100%;
  color: #64748b;
  line-height: 1.35;
}

.orch-tools__save {
  align-self: flex-start;
  padding: 0.65rem 1.4rem;
  border: none;
  border-radius: 8px;
  background: var(--color-primary, #1a365d);
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}

.orch-tools__save:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
