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
  <!-- Teleport в body: сайдбар/overflow предков не режут тост -->
  <Teleport to="body">
    <div class="notification-container">
      <transition name="fade">
        <div v-if="notifications.showSuccess" class="notification success">
          <svg class="icon" viewBox="0 0 16 16" aria-hidden="true" fill="none">
            <circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/>
            <path d="M5 8l2 2 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span class="message">{{ notifications.successMessage }}</span>
        </div>
      </transition>
      <transition name="fade">
        <div
          v-if="notifications.showError"
          class="notification error"
          :class="{ 'notification--corp': isCorpError }"
        >
          <svg class="icon" viewBox="0 0 16 16" aria-hidden="true" fill="none">
            <circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5"/>
            <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
          <span v-if="corpParts" class="message">
            {{ corpParts.before }}<a
              :href="`mailto:${corpParts.email}`"
              class="notification__link"
            >{{ corpParts.email }}</a>{{ corpParts.after }}
          </span>
          <span v-else class="message">{{ notifications.errorMessage }}</span>
        </div>
      </transition>
    </div>
  </Teleport>
</template>

<script setup>
import { computed } from 'vue';
import { useNotifications } from '../composables/useNotifications';

/**
 * Читаем тот же globalThis-store, что и EmailConnect/showErrorMessage.
 * Props с Ref ломали реактивность тоста при входе из async-чанка.
 */
const { notifications } = useNotifications();

const isCorpError = computed(() => notifications.value.errorVariant === 'corp');

const corpParts = computed(() => {
  const email = String(notifications.value.errorLinkEmail || '').trim();
  const msg = String(notifications.value.errorMessage || '');
  if (!email || !msg.includes(email)) return null;
  const i = msg.indexOf(email);
  return {
    before: msg.slice(0, i),
    email,
    after: msg.slice(i + email.length),
  };
});
</script>

<style scoped>
.notification-container {
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 11000;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: none;
}
.notification-container .notification {
  pointer-events: auto;
}

.notification {
  display: flex;
  align-items: center;
  padding: 12px 18px;
  border-radius: var(--radius-md, 8px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  color: var(--color-white, #fff);
  min-width: 250px;
  max-width: 400px;
  word-wrap: break-word;
}

.notification.success {
  background-color: var(--color-success, #4CAF50);
}

.notification.error {
  background-color: var(--color-danger, #f44336);
}

/* Корп. почта: чёрный текст, синий mailto — не белый на красном */
.notification.error.notification--corp {
  background-color: #f5f5f5;
  color: #111;
  border: 1px solid #e0e0e0;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}

.notification__link {
  color: #1565c0;
  text-decoration: underline;
  font-weight: 500;
  word-break: break-all;
}

.notification__link:hover {
  color: #0d47a1;
}

.icon {
  flex-shrink: 0;
  width: 1.2em;
  height: 1.2em;
  margin-right: 10px;
}

.notification--corp .icon {
  color: #616161;
}

.message {
  flex-grow: 1;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.5s ease, transform 0.5s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateX(30px);
}

@media (max-width: 768px) {
  .notification-container {
    left: 12px;
    right: 12px;
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
  }
  .notification {
    min-width: 0;
    max-width: none;
  }
}
</style>
