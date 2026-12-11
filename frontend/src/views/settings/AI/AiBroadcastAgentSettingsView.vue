<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Глобальные настройки AI-агента рассылки (бывш. /contacts-list/broadcast/agent).
-->
<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('settings.ai.broadcastAgent.pageTitle')"
      :show-close="true"
      fallback="/settings/ai"
      variant="panel"
    >
      <BroadcastAgentView settings-mode />
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import BroadcastAgentView from '@/views/contacts/BroadcastAgentView.vue';

const { t } = useI18n();
</script>
