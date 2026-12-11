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
  <div class="messages-table-modal">
    <div class="messages-table-header">
      <h2>{{ t('messages.newMessages') }}</h2>
    </div>
    <div v-if="!visibleMessages.length" class="empty">{{ t('messages.noNewMessages') }}</div>
    <div v-else class="messages-list">
      <Message
        v-for="msg in visibleMessages"
        :key="msg.id"
        :message="msg"
        @hide-for-me="handleHideForMe"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, defineProps, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Message from './Message.vue';

const { t } = useI18n();
const props = defineProps({
  messages: { type: Array, required: true }
});

const hiddenMessageIds = ref(new Set());

const visibleMessages = computed(() => (
  (props.messages || []).filter((msg) => !(msg?.id != null && hiddenMessageIds.value.has(msg.id)))
));

function handleHideForMe(messageId) {
  if (messageId == null || messageId === '') return;
  const next = new Set(hiddenMessageIds.value);
  next.add(messageId);
  hiddenMessageIds.value = next;
}
</script>

<style scoped>
.messages-table-modal {
  background: #fff;
  border-radius: 16px;
  box-shadow: 0 4px 32px rgba(0,0,0,0.12);
  padding: 32px 24px 24px 24px;
  width: 100%;
  margin-top: 40px;
  position: relative;
  overflow-x: auto;
}
.messages-table-header {
  display: flex;
  align-items: center;
  margin-bottom: 24px;
}
.empty {
  color: #888;
  text-align: center;
  margin: 20px 0;
}
.messages-list {
  display: flex;
  flex-direction: column;
  gap: 18px;
}


/* TZ package R */
@media (max-width: 768px) {
  .page, .panel, .view, .container, [class*="container"], [class*="panel"], [class*="wrapper"], [class*="management"], [class*="settings"] {
    max-width: 100%;
    box-sizing: border-box;
  }
  .form-row, .row, .actions, .toolbar, .header-row, .filters {
    flex-wrap: wrap;
  }
  [class*="grid"], .form-row {
    grid-template-columns: 1fr !important;
  }
}
</style> 