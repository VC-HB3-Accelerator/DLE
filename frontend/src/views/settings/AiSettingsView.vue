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
  <AdminPageShell
    :show-close="true"
    :fallback="demoMode ? '/management' : '/settings'"
  >
    <section class="ai-hub-section">
      <h2 class="ai-hub-section__title">{{ t('settings.ai.hub.products') }}</h2>
      <HubGrid>
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/orchestrator')"
          :disabled="demoGuest"
          :title="t('settings.ai.orchestrator.title')"
          :description="t('settings.ai.orchestrator.description')"
          @open="goTo('/settings/ai/orchestrator')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/assistant')"
          :disabled="demoGuest"
          :title="t('settings.ai.assistant.title')"
          :description="t('settings.ai.assistant.description')"
          @open="goTo('/settings/ai/assistant')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/broadcast-agent')"
          :disabled="demoGuest"
          :title="t('settings.ai.broadcastAgent.title')"
          :description="t('settings.ai.broadcastAgent.description')"
          @open="goTo('/settings/ai/broadcast-agent')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/conference-agent')"
          :disabled="demoGuest"
          :title="t('settings.ai.conferenceAgent.title')"
          :description="t('settings.ai.conferenceAgent.description')"
          @open="goTo('/settings/ai/conference-agent')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/site-parser')"
          :disabled="demoGuest"
          :title="t('settings.ai.siteParser.title')"
          :description="t('settings.ai.siteParser.description')"
          @open="goTo('/settings/ai/site-parser')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/voice-call')"
          :disabled="demoGuest"
          :title="t('settings.ai.voiceCall.pageTitle')"
          :description="t('settings.ai.voiceCall.linkFromAssistantDesc')"
          @open="goTo('/settings/ai/voice-call')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/translation')"
          :disabled="demoGuest"
          :title="t('settings.ai.translation.title')"
          :description="t('settings.ai.translation.cardDescription')"
          @open="goTo('/settings/ai/translation')"
        />
      </HubGrid>
    </section>

    <section class="ai-hub-section">
      <h2 class="ai-hub-section__title">{{ t('settings.ai.hub.knowledge') }}</h2>
      <HubGrid>
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/rag')"
          :disabled="demoGuest"
          :title="t('settings.ai.rag.title')"
          :description="t('settings.ai.rag.description')"
          @open="goTo('/settings/ai/rag')"
        />
      </HubGrid>
    </section>

    <section class="ai-hub-section">
      <h2 class="ai-hub-section__title">{{ t('settings.ai.hub.providers') }}</h2>
      <HubGrid>
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/openai')"
          :disabled="demoGuest"
          :title="t('settings.ai.openai.title')"
          :description="t('settings.ai.openai.description')"
          @open="goTo('/settings/ai/openai')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/deepseek')"
          :disabled="demoGuest"
          :title="t('settings.ai.deepseek.title')"
          :description="t('settings.ai.deepseek.description')"
          @open="goTo('/settings/ai/deepseek')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/qwencloud')"
          :disabled="demoGuest"
          :title="t('settings.ai.qwencloud.title')"
          :description="t('settings.ai.qwencloud.description')"
          @open="goTo('/settings/ai/qwencloud')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/grok')"
          :disabled="demoGuest"
          :title="t('settings.ai.grok.title')"
          :description="t('settings.ai.grok.description')"
          @open="goTo('/settings/ai/grok')"
        />
        <HubCard
          v-if="demoGuest || canAccessPath('/settings/ai/ollama')"
          :disabled="demoGuest"
          :title="t('settings.ai.ollama.title')"
          :description="t('settings.ai.ollama.description')"
          @open="goTo('/settings/ai/ollama')"
        />
      </HubGrid>
    </section>

    <NoAccessModal
      :show="showNoAccessModal"
      :title="t('settings.accessRestricted')"
      :message="t('settings.ai.adminOnly')"
      @close="showNoAccessModal = false"
    />
  </AdminPageShell>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { usePermissions } from '@/composables/usePermissions';
import { useAuthContext } from '@/composables/useAuth';
import NoAccessModal from '@/components/NoAccessModal.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import HubGrid from '@/components/admin/HubGrid.vue';
import HubCard from '@/components/admin/HubCard.vue';
import { canAccessPath, ensureScreenAccessLoaded } from '@/composables/useScreenAccess.js';

const props = defineProps({
  demoMode: { type: Boolean, default: false }
});
const { t } = useI18n();
const router = useRouter();
const { checkAuth, checkUserAccessLevel, address, isAuthenticated } = useAuthContext();
const { canManageSettings } = usePermissions();
const isGuest = computed(() => !isAuthenticated.value);
const demoGuest = computed(() => props.demoMode || isGuest.value);
const showNoAccessModal = ref(false);

onMounted(async () => {
  if (props.demoMode) return;
  await ensureScreenAccessLoaded();
  await checkAuth();
  if (isAuthenticated.value && address.value) {
    await checkUserAccessLevel(address.value);
  }
});

async function goTo(path) {
  if (props.demoMode) return;
  await checkAuth();
  if (isAuthenticated.value && address.value) {
    await checkUserAccessLevel(address.value);
  }
  if (!canManageSettings.value) {
    showNoAccessModal.value = true;
    return;
  }
  router.push(path);
}
</script>

<style scoped>
.ai-hub-section {
  margin-bottom: var(--spacing-2xl, 2rem);
}

.ai-hub-section:last-of-type {
  margin-bottom: 0;
}

.ai-hub-section__title {
  margin: 0 0 var(--spacing-md, 0.75rem);
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--color-dark, #1a1a1a);
  line-height: 1.3;
}
</style>
