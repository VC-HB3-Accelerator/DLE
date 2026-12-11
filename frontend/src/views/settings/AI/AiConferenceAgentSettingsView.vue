<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Глобальные настройки ИИ-агента конференции (бывш. /conferences/:id/agent).
-->
<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('settings.ai.conferenceAgent.pageTitle')"
      :show-close="true"
      fallback="/settings/ai"
      variant="panel"
    >
      <ConferenceAgentView settings-mode />
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import ConferenceAgentView from '@/views/contacts/ConferenceAgentView.vue';

const { t } = useI18n();
</script>
