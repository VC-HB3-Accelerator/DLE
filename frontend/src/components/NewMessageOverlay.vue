<!-- Новое входящее сообщение (public или личка): всплывает на любой странице, кроме открытого чата с отправителем. -->
<template>
  <TransitionGroup name="new-message" tag="div" class="new-message-stack" aria-live="polite">
    <section
      v-for="notice in notices"
      :key="notice.key"
      class="new-message"
      role="status"
      :aria-label="t('newMessageNotice.title')"
    >
      <header class="new-message__head">
        <strong>{{ t('newMessageNotice.title') }}</strong>
        <span v-if="notice.messageType === 'admin_chat'" class="new-message__tag">
          {{ t('newMessageNotice.private') }}
        </span>
      </header>
      <p class="new-message__from">
        {{ t('newMessageNotice.from', { name: senderLabel(notice) }) }}
      </p>
      <p v-if="notice.preview" class="new-message__preview">{{ notice.preview }}</p>
      <div class="new-message__actions">
        <button
          type="button"
          class="new-message__button new-message__button--open"
          @click="open(notice)"
        >
          {{ t('newMessageNotice.open') }}
        </button>
        <button type="button" class="new-message__button" @click="hide(notice.key)">
          {{ t('newMessageNotice.hide') }}
        </button>
      </div>
    </section>
  </TransitionGroup>
</template>

<script setup>
  import { onBeforeUnmount, onMounted, ref } from 'vue';
  import { useI18n } from 'vue-i18n';
  import { useRoute, useRouter } from 'vue-router';
  import wsModule from '@/services/websocketService';
  import { useAuthContext } from '@/composables/useAuth';
  import { startInboxUnread, stopInboxUnread } from '@/composables/useInboxUnread';
  import { playNotifySound, primeNotifySound } from '@/utils/notifySound';

  const VISIBLE_LIMIT = 3;
  const AUTO_HIDE_MS = 15000;

  const { t } = useI18n();
  const route = useRoute();
  const router = useRouter();
  const { userId } = useAuthContext();
  const { websocketService } = wsModule;

  const notices = ref([]);
  const timers = new Map();
  let unsubscribe = null;

  function senderLabel(notice) {
    return notice.senderName || t('newMessageNotice.senderFallback', { id: notice.senderId });
  }

  function isChatOpen(notice) {
    const sender = String(notice.senderId);
    if (notice.messageType === 'admin_chat') {
      return route.name === 'admin-chat' && String(route.params.adminId) === sender;
    }
    // Своя карточка тоже показывает входящие public
    return (
      route.name === 'contact-details' &&
      [sender, String(userId.value)].includes(String(route.params.id))
    );
  }

  function hide(key) {
    clearTimeout(timers.get(key));
    timers.delete(key);
    notices.value = notices.value.filter((n) => n.key !== key);
  }

  function onNotice(data) {
    if (!data?.senderId) return;
    if (isChatOpen(data)) {
      playNotifySound();
      return;
    }
    const key = String(data.messageId || `${data.senderId}:${data.timestamp}`);
    if (notices.value.some((n) => n.key === key)) return;
    notices.value = [{ ...data, key }, ...notices.value];
    notices.value.slice(VISIBLE_LIMIT).forEach((n) => hide(n.key));
    playNotifySound();
    timers.set(
      key,
      setTimeout(() => hide(key), AUTO_HIDE_MS)
    );
  }

  function open(notice) {
    hide(notice.key);
    const id = String(notice.senderId);
    router.push(
      notice.messageType === 'admin_chat'
        ? { name: 'admin-chat', params: { adminId: id } }
        : { name: 'contact-details', params: { id } }
    );
  }

  onMounted(() => {
    primeNotifySound();
    unsubscribe = websocketService.onPersistent('new-message-notice', onNotice);
    websocketService.ensureConnected();
    startInboxUnread();
  });

  onBeforeUnmount(() => {
    unsubscribe?.();
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
    stopInboxUnread();
  });
</script>

<style scoped>
  .new-message-stack {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 1280;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(340px, calc(100vw - 32px));
    pointer-events: none;
  }

  .new-message {
    padding: 14px 16px;
    border: 1px solid var(--theme-border, #e2e5ea);
    border-radius: 12px;
    background: var(--theme-bg, #fff);
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.2);
    font-size: 14px;
    line-height: 1.45;
    pointer-events: auto;
  }

  .new-message__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }

  .new-message__tag {
    padding: 1px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--color-primary, #409eff) 15%, white);
    color: var(--color-primary, #409eff);
    font-size: 12px;
    font-weight: 600;
  }

  .new-message__from {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .new-message__preview {
    display: -webkit-box;
    margin: 4px 0 0;
    overflow: hidden;
    color: var(--color-text-light, #667);
    font-size: 13px;
    overflow-wrap: anywhere;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
  }

  .new-message__actions {
    display: flex;
    gap: 8px;
    margin-top: 12px;
  }

  .new-message__button {
    flex: 1;
    padding: 8px 12px;
    border: 1px solid var(--color-border, #d0d5dd);
    border-radius: 8px;
    background: var(--theme-bg, #fff);
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .new-message__button--open {
    border-color: var(--color-primary, #409eff);
    background: var(--color-primary, #409eff);
    color: #fff;
  }

  .new-message-enter-active,
  .new-message-leave-active {
    transition:
      opacity 0.25s ease,
      transform 0.25s ease;
  }

  .new-message-enter-from,
  .new-message-leave-to {
    opacity: 0;
    transform: translateY(12px);
  }

  @media (max-width: 520px) {
    .new-message-stack {
      right: 12px;
      bottom: 12px;
      left: 12px;
      width: auto;
    }
  }
</style>
