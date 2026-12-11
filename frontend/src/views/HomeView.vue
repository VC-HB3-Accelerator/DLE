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
  <BaseLayout
    :is-authenticated="isAuthenticated"
    :identities="identities"
    :token-balances="tokenBalances"
    :is-loading-tokens="isLoadingTokens"
    @auth-action-completed="$emit('auth-action-completed')"
  >
    <div class="home-management">
      <!-- Чат интерфейс -->
      <div class="chat-wrapper">
        <template v-if="auth.userAccessLevel.value && auth.userAccessLevel.value.hasAccess">
          <ChatInterface 
            :messages="messages" 
            :is-loading="isLoading || isConnectingWallet"
            :has-more-messages="messageLoading.hasMoreMessages"
            :currentUserId="auth.userId.value"
            v-model:newMessage="newMessage"
            v-model:attachments="attachments"
            :welcome="cmsWelcome"
            @send-message="handleSendMessage"
            @load-more="loadMessages"
            @remove-consent-messages="handleRemoveConsentMessages"
          />
        </template>
        <template v-else>
          <ChatInterface 
            :messages="messages" 
            :is-loading="isLoading || isConnectingWallet"
            :has-more-messages="messageLoading.hasMoreMessages"
            :currentUserId="auth.userId.value"
            v-model:newMessage="newMessage"
            v-model:attachments="attachments"
            :welcome="cmsWelcome"
            @send-message="handleSendMessage"
            @load-more="loadMessages"
            @remove-consent-messages="handleRemoveConsentMessages"
          />
        </template>
      </div>
    </div>
  </BaseLayout>
</template>

<script setup>
  import { ref, onMounted, watch, onBeforeUnmount, defineProps, defineEmits } from 'vue';
  import { useRouter, useRoute } from 'vue-router';
  import { useI18n } from 'vue-i18n';
  import { useAuthContext } from '../composables/useAuth';
  import { useChat } from '../composables/useChat';
  import { connectWithWallet } from '../services/wallet';
  import eventBus from '../utils/eventBus';
  import BaseLayout from '../components/BaseLayout.vue';
  import ChatInterface from '../components/ChatInterface.vue';

  // console.log('HomeView.vue: Using BaseLayout');

  // Определяем props, переданные из App.vue через RouterView
  const props = defineProps({
    isAuthenticated: Boolean,
    identities: Array,
    tokenBalances: Object,
    isLoadingTokens: Boolean
  });

  // Определяем emits
  const emit = defineEmits(['auth-action-completed']);

  // =====================================================================
  // 1. ИСПОЛЬЗОВАНИЕ COMPOSABLES
  // =====================================================================

  const { t } = useI18n();
  const auth = useAuthContext();
  const router = useRouter();
  const route = useRoute();

  /** После входа главная `/` сразу уходит на `/contacts/{userId}`. */
  function redirectAuthedHomeToOwnContact() {
    if (!auth.isAuthenticated.value) return;
    if (route.name !== 'home') return;
    const id = Number(auth.userId.value);
    if (!Number.isInteger(id) || id <= 0) return;
    router.replace({ name: 'contact-details', params: { id: String(id) } });
  }

  // =====================================================================
  // 2. СОСТОЯНИЯ КОМПОНЕНТА
  // =====================================================================

  const isConnectingWallet = ref(false); // Флаг для процесса подключения кошелька

  // =====================================================================
  // 3. ИСПОЛЬЗОВАНИЕ ЧАТА
  // =====================================================================

  const {
    messages,
    cmsWelcome,
    newMessage,
    attachments,
    isLoading,
    messageLoading,
    loadMessages,
    handleSendMessage,
    linkGuestMessagesAfterAuth,
  } = useChat(auth);

  // =====================================================================
  // 4. ЖИЗНЕННЫЙ ЦИКЛ
  // =====================================================================

  let unsubscribe = null;
  const clearChatData = () => { messages.value = []; };
  const refreshChatData = () => loadMessages({ initial: true });

  function updateHomeSeo() {
    const origin = window.location.origin;
    const canonicalUrl = `${origin}/`;
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', canonicalUrl);
    let ogUrl = document.querySelector('meta[property="og:url"]');
    if (!ogUrl) {
      ogUrl = document.createElement('meta');
      ogUrl.setAttribute('property', 'og:url');
      document.head.appendChild(ogUrl);
    }
    ogUrl.setAttribute('content', canonicalUrl);
  }

  // watch на верхнем уровне setup — сработает и после позднего checkAuth
  watch(
    [() => auth.isAuthenticated.value, () => auth.userId.value],
    () => redirectAuthedHomeToOwnContact()
  );

  onMounted(async () => {
    updateHomeSeo();

    const askText = route.query.ask != null ? String(route.query.ask).trim() : '';
    const shouldSendAsk = String(route.query.sendAsk || '') === '1';

    // Только подставить в поле (старый ?ask=). Автоотправка с объявления — без дубля в input.
    if (askText && !shouldSendAsk) {
      newMessage.value = askText;
    }

    if (route.query.pageId) {
      console.log('[HomeView] Ask AI context pageId:', route.query.pageId);
    }

    if (route.query.ask || route.query.pageId || route.query.sendAsk) {
      await router.replace({ path: '/', query: {} });
    }

    // Гость с объявления: сразу отправить «Консультация: …» в чат на `/`
    if (
      shouldSendAsk
      && askText
      && !auth.isAuthenticated.value
    ) {
      newMessage.value = '';
      await handleSendMessage({ message: askText, attachments: [] });
    }

    redirectAuthedHomeToOwnContact();

    // Подписка на события авторизации
    unsubscribe = eventBus.on('auth-state-changed', handleAuthEvent);
    
    window.addEventListener('clear-application-data', clearChatData);
    window.addEventListener('refresh-application-data', refreshChatData);
  });

  onBeforeUnmount(() => {
    // Отписка от события при удалении компонента
    if (unsubscribe) {
      unsubscribe();
    }
    window.removeEventListener('clear-application-data', clearChatData);
    window.removeEventListener('refresh-application-data', refreshChatData);
  });

  // =====================================================================
  // 5. ОБРАБОТКА СОБЫТИЙ АВТОРИЗАЦИИ
  // =====================================================================

  // Функция обновления сообщений после авторизации
  const handleAuthEvent = async (eventData) => {
    const loggedIn = eventData?.isAuthenticated ?? eventData?.authenticated;
    if (loggedIn) {
      redirectAuthedHomeToOwnContact();
      // Гостевой CMS-welcome не переносим в авторизованный чат (ТЗ: не дублировать после входа).
      messages.value = messages.value.filter((m) => !m.cmsEphemeral);
      await linkGuestMessagesAfterAuth();
      await loadMessages({ initial: true, authType: eventData.authType || 'wallet' });
    } else {
      await loadMessages({ initial: true });
    }
  };

  // Функция удаления системных сообщений о согласиях после подписания
  const handleRemoveConsentMessages = (messageIds) => {
    if (messageIds && Array.isArray(messageIds)) {
      messages.value = messages.value.filter(msg => !messageIds.includes(msg.id));
    }
  };
</script>

<style scoped>
.home-management {
  padding: 20px;
  background-color: var(--color-white);
  border-radius: var(--radius-lg);
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  height: 100%;
}

.management-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 2rem;
  padding-bottom: 1rem;
  border-bottom: 2px solid #e9ecef;
  flex-shrink: 0;
}

.header-content h1 {
  margin: 0;
  color: var(--color-primary);
  font-size: 2rem;
  font-weight: 700;
}

.chat-wrapper {
  background: white;
  border-radius: 12px;
  overflow: hidden;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
}

/* Адаптивность */
@media (max-width: 768px) {
  .management-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 1rem;
  }
  
  .header-content h1 {
    font-size: 1.5rem;
  }
  
  .home-management {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    max-width: 100%;
    max-height: calc(100dvh - var(--header-height, 65px) - 16px);
    height: auto;
    padding: 16px;
    padding-bottom: 0;
    overflow: hidden;
  }
  
  .chat-wrapper {
    border-radius: 8px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
}

@media (max-width: 480px) {
  .home-management {
    padding: 12px;
    padding-bottom: 0;
  }
  
  .management-header {
    margin-bottom: 1rem;
    padding-bottom: 0.5rem;
  }
  
  .header-content h1 {
    font-size: 1.3rem;
  }
  
  .chat-wrapper {
    border-radius: 6px;
  }
}
</style>
