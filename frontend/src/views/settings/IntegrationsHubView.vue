<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Хаб интеграций: API-ключи, Email, Telegram, VPN.
-->
<template>
  <AdminPageShell
    :title="t('settings.security.integrations.hubTitle')"
    :show-close="true"
    :fallback="demoMode ? '/management' : '/settings/security'"
  >
    <p class="integrations-hub__intro">{{ t('settings.security.integrations.hubIntro') }}</p>
    <HubGrid>
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/api')"
        :disabled="demoGuest"
        :title="t('settings.security.integrations.apiCardTitle')"
        :description="t('settings.security.integrations.apiCardDescription')"
        @open="goTo('/settings/security/integrations/api')"
      />
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/scan')"
        :disabled="demoGuest"
        :title="t('settings.security.integrations.scanCardTitle')"
        :description="t('settings.security.integrations.scanCardDescription')"
        @open="goTo('/settings/security/integrations/scan')"
      />
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/publish')"
        :disabled="demoGuest"
        :title="t('settings.security.integrations.publishCardTitle')"
        :description="t('settings.security.integrations.publishCardDescription')"
        @open="goTo('/settings/security/integrations/publish')"
      />
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/email')"
        :disabled="demoGuest"
        :title="t('settings.ai.email.title')"
        :description="t('settings.ai.email.description')"
        @open="goTo('/settings/security/integrations/email')"
      />
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/telegram')"
        :disabled="demoGuest"
        :title="t('settings.ai.telegram.title')"
        :description="t('settings.ai.telegram.description')"
        @open="goTo('/settings/security/integrations/telegram')"
      />
      <HubCard
        v-if="demoGuest || canAccessPath('/settings/security/integrations/vpn')"
        :disabled="demoGuest"
        :title="t('settings.ai.vpn.title')"
        :description="t('settings.ai.vpn.cardDescription')"
        @open="goTo('/settings/security/integrations/vpn')"
      />
    </HubGrid>

    <NoAccessModal
      :show="showNoAccessModal"
      :title="t('settings.accessRestricted')"
      :message="t('settings.security.rpcAdminOnly')"
      @close="showNoAccessModal = false"
    />
  </AdminPageShell>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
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
  demoMode: { type: Boolean, default: false },
});

const { t } = useI18n();
const router = useRouter();
const { canManageSettings } = usePermissions();
const { checkAuth, checkUserAccessLevel, address, isAuthenticated } = useAuthContext();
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
.integrations-hub__intro {
  margin: 0 0 16px;
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}
</style>
