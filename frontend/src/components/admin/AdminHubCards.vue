<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Карточки разделов CRM и настроек на хабе `/management`.
-->

<template>
  <div class="admin-hub-cards">
    <HubGrid>
      <HubCard
        v-if="isGuest || canAccessPath('/contacts-list')"
        :title="t('crm.contacts')"
        :description="t('crm.contactsDesc')"
        :to="isGuest ? { name: 'demo-contacts' } : { name: 'contacts-list' }"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/content')"
        :title="t('crm.content')"
        :description="t('crm.contentDesc')"
        :to="{ name: 'content-list' }"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/vds')"
        :title="t('crm.vds')"
        :description="t('crm.vdsDesc')"
        :to="isGuest ? { name: 'demo-vds' } : { name: 'vds-management' }"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/tables')"
        :title="t('crm.tables')"
        :description="t('crm.tablesDesc')"
        :to="isGuest ? { name: 'demo-tables' } : { name: 'tables-list' }"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/crm/store')"
        :title="t('crm.store')"
        :description="t('crm.storeDesc')"
        :to="isGuest ? { name: 'storefront' } : { name: 'crm-store' }"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/settings/ai')"
        :title="t('settings.index.ai.title')"
        :description="t('settings.index.ai.description')"
        :to="isGuest ? { name: 'demo-ai' } : '/settings/ai'"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/settings/security')"
        :title="t('settings.index.security.title')"
        :description="t('settings.index.security.description')"
        :to="isGuest ? { name: 'demo-security' } : '/settings/security'"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/settings/sidebar')"
        :title="t('settings.index.sidebar.title')"
        :description="t('settings.index.sidebar.description')"
        @open="goToSidebar"
      />
      <HubCard
        v-if="isGuest || canAccessPath('/settings/updates')"
        :title="t('settings.index.updates.title')"
        :description="t('settings.index.updates.description')"
        @open="goToUpdates"
      />
    </HubGrid>
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthContext } from '@/composables/useAuth';
import HubGrid from '@/components/admin/HubGrid.vue';
import HubCard from '@/components/admin/HubCard.vue';
import { canAccessPath, ensureScreenAccessLoaded } from '@/composables/useScreenAccess.js';

const { t } = useI18n();
const router = useRouter();
const { isAuthenticated } = useAuthContext();
const isGuest = computed(() => !isAuthenticated.value);

onMounted(() => {
  ensureScreenAccessLoaded();
});

function goToSidebar() {
  router.push({ name: isGuest.value ? 'demo-sidebar' : 'settings-sidebar' });
}

function goToUpdates() {
  router.push({ name: isGuest.value ? 'demo-updates' : 'settings-updates' });
}
</script>
