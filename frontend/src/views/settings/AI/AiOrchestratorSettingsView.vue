<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Настройки оркестратора: инструменты, доступ, модели, агенты, навыки.
-->
<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('settings.ai.orchestrator.pageTitle')"
      :show-close="true"
      fallback="/settings/ai"
      variant="panel"
    >
      <p class="orch-settings__intro">{{ t('settings.ai.orchestrator.intro') }}</p>

      <nav class="orch-settings__tabs" role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          class="orch-settings__tab"
          :class="{ active: activeTab === tab.id }"
          role="tab"
          :aria-selected="activeTab === tab.id"
          @click="setTab(tab.id)"
        >
          {{ t(tab.labelKey) }}
        </button>
      </nav>

      <div class="orch-settings__body">
        <OrchestratorToolsPane v-if="activeTab === 'tools'" />
        <OrchestratorAccessPane v-else-if="activeTab === 'access'" />
        <MediaAgentModelsPane v-else-if="activeTab === 'models'" />
        <MediaAgentAgentsPane v-else-if="activeTab === 'agents'" />
        <MediaAgentSkillsPane v-else-if="activeTab === 'skills'" />
      </div>
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import OrchestratorToolsPane from '@/components/content/OrchestratorToolsPane.vue';
import OrchestratorAccessPane from '@/components/content/OrchestratorAccessPane.vue';
import MediaAgentModelsPane from '@/components/content/MediaAgentModelsPane.vue';
import MediaAgentAgentsPane from '@/components/content/MediaAgentAgentsPane.vue';
import MediaAgentSkillsPane from '@/components/content/MediaAgentSkillsPane.vue';

const TAB_IDS = new Set(['tools', 'access', 'models', 'agents', 'skills']);

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const tabs = [
  { id: 'tools', labelKey: 'settings.ai.orchestrator.tabTools' },
  { id: 'access', labelKey: 'settings.ai.orchestrator.tabAccess' },
  { id: 'models', labelKey: 'settings.ai.orchestrator.tabModels' },
  { id: 'agents', labelKey: 'settings.ai.orchestrator.tabAgents' },
  { id: 'skills', labelKey: 'settings.ai.orchestrator.tabSkills' },
];

const activeTab = computed(() => {
  const q = String(route.query.tab || 'tools');
  return TAB_IDS.has(q) ? q : 'tools';
});

function setTab(id) {
  if (!TAB_IDS.has(id)) return;
  router.replace({ name: 'ai-orchestrator-settings', query: { ...route.query, tab: id } });
}

watch(
  () => route.query.tab,
  (tab) => {
    if (tab && !TAB_IDS.has(String(tab))) {
      router.replace({ name: 'ai-orchestrator-settings', query: { ...route.query, tab: 'tools' } });
    }
  },
  { immediate: true }
);
</script>

<style scoped>
.orch-settings__intro {
  margin: 0 0 var(--spacing-md, 0.75rem);
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}

.orch-settings__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-bottom: var(--spacing-lg, 1rem);
}

.orch-settings__tab {
  border: 1px solid var(--color-border, #e5e7eb);
  background: var(--color-white, #fff);
  color: var(--color-dark, #1a1a1a);
  border-radius: var(--block-radius, 8px);
  padding: 0.45rem 0.85rem;
  font-size: 0.95rem;
  cursor: pointer;
}

.orch-settings__tab.active {
  border-color: var(--color-primary, #2e7d32);
  color: var(--color-primary, #2e7d32);
  font-weight: 600;
}

.orch-settings__body {
  width: 100%;
}
</style>
