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
  <nav class="broadcast-nav">
    <a
      v-for="item in navItems"
      :key="item.name"
      href="#"
      class="broadcast-nav-link"
      :class="{ 'is-active': isNavActive(item.name) }"
      @click.prevent="goNav(item.name)"
    >
      {{ t(item.labelKey) }}
    </a>
  </nav>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

const BROADCAST_IDS_STORAGE_KEY = 'broadcastRecipientIds';
const BROADCAST_SELECTED_CAMPAIGN_IDS_KEY = 'broadcastSelectedCampaignIds';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const navItems = [
  { name: 'contacts-broadcast', labelKey: 'contacts.broadcast.nav.create' },
  { name: 'ai-broadcast-agent-settings', labelKey: 'contacts.broadcast.nav.agent' },
  { name: 'contacts-broadcast-analytics', labelKey: 'contacts.broadcast.nav.analytics' },
  { name: 'contacts-broadcast-history', labelKey: 'contacts.broadcast.nav.history' },
];

function getNavTarget(routeName) {
  // Аналитика — чекбоксы Истории (sessionStorage) или ?campaignIds= в URL
  if (routeName === 'contacts-broadcast-analytics') {
    const fromQuery = route.query.campaignIds || route.query.campaign_ids;
    const fromHistorySelection = sessionStorage.getItem(BROADCAST_SELECTED_CAMPAIGN_IDS_KEY);
    const campaignIds = fromQuery || fromHistorySelection;
    return campaignIds
      ? { name: routeName, query: { campaignIds: String(campaignIds) } }
      : { name: routeName };
  }

  // Создание / агент — сохраняем выбор контактов
  if (routeName === 'contacts-broadcast' || routeName === 'ai-broadcast-agent-settings') {
    const ids = route.query.ids || sessionStorage.getItem(BROADCAST_IDS_STORAGE_KEY);
    return ids
      ? { name: routeName, query: { ids: String(ids) } }
      : { name: routeName };
  }

  return { name: routeName };
}

function goNav(routeName) {
  // Читаем sessionStorage в момент клика (computed не видит запись из Истории)
  router.push(getNavTarget(routeName));
}

function isNavActive(routeName) {
  if (route.name === routeName) return true;
  // Детали кампании — тоже «История»
  if (routeName === 'contacts-broadcast-history'
    && route.name === 'contacts-broadcast-campaign') {
    return true;
  }
  return false;
}
</script>

<style scoped>
.broadcast-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.broadcast-nav-link {
  display: inline-flex;
  align-items: center;
  padding: 8px 16px;
  border-radius: var(--block-radius);
  border: 1px solid var(--color-border);
  background: var(--color-white);
  color: var(--color-grey);
  text-decoration: none;
  font-size: var(--font-size-md);
  transition: background 0.2s, border-color 0.2s, color 0.2s;
  cursor: pointer;
}

.broadcast-nav-link:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.broadcast-nav-link.is-active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--color-white);
}

/* TZ package C */
@media (max-width: 768px) {
  .broadcast-nav, nav {
    max-width: 100%;
    box-sizing: border-box;
    flex-wrap: wrap;
  }
}
</style>
