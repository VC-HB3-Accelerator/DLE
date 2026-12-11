<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Глобальные настройки ИИ-парсера сайтов (бывш. /contacts-list/parser).
-->
<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('settings.ai.siteParser.pageTitle')"
      :show-close="true"
      fallback="/settings/ai"
      variant="panel"
    >
      <p class="site-parser-settings__lead">{{ t('settings.ai.siteParser.description') }}</p>
      <div class="site-parser-settings__nav">
        <router-link class="site-parser-settings__link" :to="{ name: 'contacts-parse-propose-report' }">
          {{ t('contacts.parser.report.openLink') }}
        </router-link>
      </div>
      <ContactSiteParserView />
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import ContactSiteParserView from '@/views/contacts/ContactSiteParserView.vue';

const { t } = useI18n();
</script>

<style scoped>
.site-parser-settings__lead {
  margin: 0 0 var(--spacing-md, 0.75rem);
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}

.site-parser-settings__nav {
  margin: 0 0 var(--spacing-md, 0.75rem);
}

.site-parser-settings__link {
  color: var(--color-primary, #2563eb);
  font-size: 0.95rem;
  text-decoration: none;
}

.site-parser-settings__link:hover {
  text-decoration: underline;
}
</style>
