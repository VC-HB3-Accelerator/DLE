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
  <BaseLayout>
    <div class="broadcast-page page-with-close">
      <PageCloseButton :before-close="clearOnLeave" />
      <div class="broadcast-topbar">
        <BroadcastNav />
      </div>

      <router-view />
    </div>
  </BaseLayout>
</template>

<script setup>
import { watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import BaseLayout from '@/components/BaseLayout.vue';
import PageCloseButton from '@/components/PageCloseButton.vue';
import BroadcastNav from './BroadcastNav.vue';

const BROADCAST_IDS_STORAGE_KEY = 'broadcastRecipientIds';
const BROADCAST_SECTION_PATH = '/contacts-list/broadcast';

const { t } = useI18n();
const route = useRoute();

watch(
  () => route.query.ids,
  (ids) => {
    if (ids) {
      sessionStorage.setItem(BROADCAST_IDS_STORAGE_KEY, String(ids));
    }
  },
  { immediate: true }
);

function clearOnLeave({ backPath }) {
  if (backPath?.startsWith(BROADCAST_SECTION_PATH)) return;
  sessionStorage.removeItem(BROADCAST_IDS_STORAGE_KEY);
  sessionStorage.removeItem('broadcastActiveCampaignId');
}
</script>

<style scoped>
.broadcast-page {
  max-width: 960px;
  margin: 0 auto;
  padding: 24px;
  position: relative;
}

.broadcast-topbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 20px;
}

@media (max-width: 768px) {
  .broadcast-page {
    padding: 12px;
  }

  .broadcast-topbar {
    flex-direction: column;
    align-items: stretch;
  }
}

/* TZ package C: bp normalized */
</style>
