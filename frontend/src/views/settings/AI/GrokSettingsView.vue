<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('settings.ai.grok.pageTitle')"
      :show-close="true"
      fallback="/settings/ai"
      variant="panel"
    >
      <AIProviderSettings
        provider="grok"
        :label="t('settings.ai.grok.label')"
        :description="t('settings.ai.grok.providerDescription')"
        api-key-placeholder="xai-..."
        base-url-placeholder="https://api.x.ai/v1"
        :show-api-key="true"
        :show-base-url="true"
        :show-proxy="false"
      />
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import AIProviderSettings from '@/views/settings/AIProviderSettings.vue';

const { t } = useI18n();
</script>
