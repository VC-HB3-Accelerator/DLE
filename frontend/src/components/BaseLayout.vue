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
  <div class="app-container" :class="{ 'app-container--document-scroll': documentScroll }">
    <!-- Основной контент -->
    <div
      ref="mainContentRef"
      class="main-content"
      :class="{
        'no-right-sidebar': !showWalletSidebar,
        'has-left-sidebar': showPersonalSidebar && authIsAuthenticated,
        'main-content--document-scroll': documentScroll,
        'main-content--no-scrollbar': hideScrollbar,
      }"
    >
      <!-- Шапка сайта -->
      <Header
        :is-sidebar-open="showWalletSidebar"
        :is-personal-sidebar-open="showPersonalSidebar"
        :show-personal-toggle="authIsAuthenticated"
        @toggle-sidebar="toggleWalletSidebar"
        @toggle-personal-sidebar="togglePersonalSidebar"
      />

      <!-- Основной контент страницы (передается через слот) -->
      <slot></slot>
    </div>

    <!-- Правая панель с информацией о кошельке -->
    <Sidebar
      v-model="showWalletSidebar"
      :is-authenticated="authIsAuthenticated"
      :auth-ready="authIsReady"
      :telegram-auth="telegramAuth"
      :email-auth="emailAuth"
      :password-auth="passwordAuth"
      :token-balances="tokenBalances"
      :identities="authIdentities"
      :is-loading-tokens="isLoadingTokens"
      @wallet-auth="handleWalletAuth"
      @disconnect-wallet="disconnectWallet"
      @telegram-auth="handleTelegramAuth"
      @cancel-telegram-auth="cancelTelegramAuth"
      @confirm-telegram-deeplink="confirmTelegramDeeplink"
      @email-auth="showEmailForm"
      @email-auth-success="onEmailAuthSuccess"
      @send-email-verification="sendEmailVerification"
      @verify-email-code="verifyEmailCode"
      @cancel-email-auth="cancelEmailAuth"
      @password-auth="showPasswordStub"
      @cancel-password-auth="cancelPasswordAuth"
    />

    <!-- Назад / наверх — правый нижний угол -->
    <PageNavWidget :scroll-container="mainContentRef" :sidebar-open="showWalletSidebar" />

    <!-- Тост: сам читает useNotifications (Teleport в body) -->
    <NotificationDisplay />
  </div>
</template>

<script setup>
import { ref, onMounted, watch, onBeforeUnmount, defineProps, defineEmits, provide, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter, useRoute } from 'vue-router';
import { useAuthContext } from '../composables/useAuth';
import { useAuthFlow } from '../composables/useAuthFlow';
import { useNotifications } from '../composables/useNotifications';
import { getFromStorage, setToStorage, removeFromStorage } from '../utils/storage';
import { connectWithWallet } from '../services/wallet';
import api from '../api/axios';
import eventBus from '../utils/eventBus';
import { loadListingIntent, clearListingIntent } from '../utils/listingIntent';
import { LISTINGS_PATH, listingPath } from '../constants/listingsPath';
import Header from './Header.vue';
import Sidebar from './Sidebar.vue';
import NotificationDisplay from './NotificationDisplay.vue';
import PageNavWidget from './PageNavWidget.vue';
import { usePersonalSidebarState } from '@/composables/usePersonalSidebarState';
import {
  canAccessPath,
  ensureScreenAccessLoaded,
  syncScreenAccessRole,
} from '@/composables/useScreenAccess.js';
import {
  hasActionAccess,
  ensureActionAccessLoaded,
  syncActionAccessRole,
} from '@/composables/useActionAccess.js';

// =====================================================================
// 1. ИСПОЛЬЗОВАНИЕ COMPOSABLES
// =====================================================================

const { t } = useI18n();
const auth = useAuthContext();
const router = useRouter();
const route = useRoute();
const { showSuccessMessage, showErrorMessage } = useNotifications();

const props = defineProps({
  isAuthenticated: Boolean,
  identities: Array,
  tokenBalances: { type: [Array, Object], default: () => [] },
  isLoadingTokens: Boolean,
  /**
   * Document-scroll: окно крутит страницу вместо внутренней колонки .main-content.
   * Включается страницами вроде /blog. На mobile (≤768) оболочка без изменений —
   * там полоса обычно скрыта, а fixed-сайдбар остаётся в прежней модели.
   */
  documentScroll: { type: Boolean, default: false },
  /** Без видимой полосы прокрутки у .main-content (прокрутка колесом / тачем остаётся). */
  hideScrollbar: { type: Boolean, default: false },
});

// Определяем emits
const emit = defineEmits(['auth-action-completed']);

// Используем useAuth напрямую для получения актуальных данных
const authIsAuthenticated = computed(() => auth.isAuthenticated.value);
const authIsReady = computed(() => Boolean(auth.authReady?.value));
const authIdentities = computed(() => auth.identities.value);
const tokenBalances = computed(() => {
  const fromAuth = auth.tokenBalances?.value;
  if (Array.isArray(fromAuth) && fromAuth.length > 0) return fromAuth;
  if (Array.isArray(props.tokenBalances) && props.tokenBalances.length > 0) return props.tokenBalances;
  return Array.isArray(fromAuth) ? fromAuth : [];
});
const isLoadingTokens = computed(() => Boolean(props.isLoadingTokens));

// Предоставляем данные дочерним компонентам через provide/inject
provide('isAuthenticated', authIsAuthenticated);
provide('identities', authIdentities);
provide('tokenBalances', tokenBalances);
provide('isLoadingTokens', isLoadingTokens);

// Отладочная информация
console.log('[BaseLayout] Auth state:', {
  isAuthenticated: authIsAuthenticated.value,
  tokenBalances: tokenBalances.value,
  isLoadingTokens: isLoadingTokens.value
});

function resumeListingIntentAfterAuth() {
  const intent = loadListingIntent();
  if (!intent?.page_id) return;
  if (intent.action === 'call') {
    clearListingIntent();
    eventBus.emit('open-voice-call', { pageId: intent.page_id });
    return;
  }
  const slug = intent.slug || String(intent.page_id);
  const targetPath = listingPath(slug);
  if (route.path !== targetPath && route.path !== `${LISTINGS_PATH}/${slug}`) {
    router.push(targetPath);
  }
}

/** Демо-хабы для гостя → рабочие экраны после логина (все 11 demo-* из router) */
const DEMO_ROUTE_TO_PROD = {
  'demo-ai': { name: 'settings-ai' },
  'demo-security': { name: 'settings-security' },
  'demo-sidebar': { name: 'settings-sidebar' },
  'demo-sidebar-text': { name: 'settings-sidebar-text' },
  'demo-sidebar-languages': { name: 'settings-sidebar-languages' },
  'demo-sidebar-auth': { name: 'settings-sidebar-auth' },
  'demo-sidebar-buttons': { name: 'settings-sidebar-buttons' },
  'demo-updates': { name: 'settings-updates' },
  'demo-contacts': { name: 'contacts-list' },
  'demo-tables': { name: 'tables-list' },
  'demo-vds': { name: 'vds-management' },
};
const DEMO_NO_ACCESS_FALLBACK = { name: 'management' };

function sessionRoleKey() {
  const level = String(auth.userAccessLevel?.value?.level || '').toLowerCase();
  if (level === 'readonly' || level === 'editor' || level === 'user') return level;
  return 'user';
}

/** B: на live только если матрица экранов + meta.permission позволяют */
function canOpenProdTarget(targetLocation) {
  const resolved = router.resolve(targetLocation);
  if (!resolved?.matched?.length) return false;
  if (!canAccessPath(resolved.path)) return false;
  for (const record of resolved.matched) {
    const perm = record.meta?.permission;
    if (perm && !hasActionAccess(perm)) return false;
    const any = record.meta?.anyPermission;
    if (Array.isArray(any) && any.length > 0 && !any.some((p) => hasActionAccess(p))) {
      return false;
    }
    if (record.meta?.requiresAuth && !auth.isAuthenticated.value) return false;
    if (record.meta?.editorOnly) {
      if (String(auth.userAccessLevel?.value?.level || '') !== 'editor') return false;
    }
  }
  return true;
}

let leavingDemo = false;

async function leaveDemoRouteIfNeeded() {
  const demoName = route.name;
  const target = DEMO_ROUTE_TO_PROD[demoName];
  if (!target || !auth.isAuthenticated.value || leavingDemo) return;

  leavingDemo = true;
  try {
    const role = sessionRoleKey();
    await Promise.all([syncScreenAccessRole(role), syncActionAccessRole(role)]).catch(() => {});
    await Promise.all([ensureScreenAccessLoaded(), ensureActionAccessLoaded()]).catch(() => {});

    if (route.name !== demoName) return;

    const dest = { ...target, query: { ...route.query } };
    if (canOpenProdTarget(dest)) {
      await router.replace(dest);
      return;
    }
    await router.replace(DEMO_NO_ACCESS_FALLBACK);
  } catch (err) {
    console.warn('[BaseLayout] leaveDemoRouteIfNeeded', err?.message || err);
  } finally {
    leavingDemo = false;
  }
}

// Callback после успешной аутентификации/привязки через Email/Telegram
const handleAuthFlowSuccess = (authType) => {
  eventBus.emit('auth-success', { authType });
  leaveDemoRouteIfNeeded();
  resumeListingIntentAfterAuth();
};

const {
  telegramAuth,
  handleTelegramAuth,
  confirmTelegramDeeplink,
  cancelTelegramAuth,
  emailAuth,
  showEmailForm,
  sendEmailVerification,
  verifyEmailCode,
  cancelEmailAuth,
  passwordAuth,
  showPasswordStub,
  cancelPasswordAuth,
} = useAuthFlow({ onAuthSuccess: handleAuthFlowSuccess });

/** EmailConnect: сброс формы + выход из /demo/* (сессия уже после verify-code) */
const onEmailAuthSuccess = () => {
  cancelEmailAuth();
  handleAuthFlowSuccess('email');
};

// =====================================================================
// 2. СОСТОЯНИЯ КОМПОНЕНТА
// =====================================================================

const showWalletSidebar = ref(false);
const mainContentRef = ref(null);
const { showPersonalSidebar, togglePersonalSidebar, setPersonalSidebarOpen } = usePersonalSidebarState();
const isConnectingWallet = ref(false); // Флаг процесса подключения кошелька

// =====================================================================
// 3. ФУНКЦИИ
// =====================================================================

/**
 * Обрабатывает аутентификацию через кошелек
 */
const handleWalletAuth = async () => {
  if (isConnectingWallet.value) return false;
  isConnectingWallet.value = true;
  try {
    const result = await connectWithWallet();
    // console.log('[BaseLayout] Результат подключения кошелька:', result);

    if (result.success) {
      // /auth/verify уже проверил SIWE-подпись и, если сессия была
      // авторизована, безопасно привязал кошелёк к текущему пользователю.
      const authResponse = await auth.checkAuth();
      if (authResponse.authenticated && authResponse.authType === 'wallet') {
        showSuccessMessage(t('auth.walletAuthSuccess'));
        emit('auth-action-completed');
        eventBus.emit('auth-success', { authType: 'wallet' });
        leaveDemoRouteIfNeeded();
        resumeListingIntentAfterAuth();
        return true;
      } else {
        showErrorMessage(t('auth.walletAuthFailed'));
        return false;
      }
    } else {
      showErrorMessage(result.error || t('auth.walletConnectError'));
      return false;
    }
  } catch (error) {
    let errorMessage = t('auth.walletGenericError');

    if (error.message && error.message.includes('MetaMask extension not found')) {
      errorMessage = t('auth.metamaskNotFound');
    } else if (error.message && error.message.includes('Failed to connect to MetaMask')) {
      errorMessage = t('auth.metamaskConnectFailed');
    } else if (error.message && error.message.includes('Invalid nonce')) {
      errorMessage = t('auth.invalidNonce');
    } else if (error.message && error.message.includes('Nonce expired')) {
      errorMessage = t('auth.nonceExpired');
    } else if (error.message) {
      errorMessage = error.message;
    }

    showErrorMessage(errorMessage);
    return false;
  } finally {
    isConnectingWallet.value = false;
  }
};

/**
 * Выполняет выход из аккаунта
 */
const disconnectWallet = async () => {
      // console.log('[BaseLayout] Выполняется выход из системы...');
  // Сразу закрываем обе панели (до location.replace в auth.disconnect)
  showWalletSidebar.value = false;
  setToStorage('showWalletSidebar', false);
  setPersonalSidebarOpen(false);
  try {
    // Используем централизованную функцию disconnect из useAuth
    const result = await auth.disconnect();
    
    if (result.success) {
      showSuccessMessage(t('auth.logoutSuccess'));
      emit('auth-action-completed');
    } else {
      showErrorMessage(result.error || t('auth.logoutError'));
    }
  } catch (error) {
    showErrorMessage(t('auth.logoutError'));
  }
};

/**
 * Переключает отображение боковой панели ОС (бургер справа)
 */
const toggleWalletSidebar = () => {
  showWalletSidebar.value = !showWalletSidebar.value;
  setToStorage('showWalletSidebar', showWalletSidebar.value);
};

watch(authIsAuthenticated, (ok) => {
  if (!ok) {
    setPersonalSidebarOpen(false);
    showWalletSidebar.value = false;
    setToStorage('showWalletSidebar', false);
  }
});

// Уже в сессии / логин без колбэка сайдбара / F5 на /demo/* — уходим с демо по правилу B
watch(
  [authIsAuthenticated, authIsReady, () => route.name],
  ([ok, ready]) => {
    if (!ok || !ready) return;
    if (!DEMO_ROUTE_TO_PROD[route.name]) return;
    leaveDemoRouteIfNeeded();
  }
);

// =====================================================================
// 4. ЖИЗНЕННЫЙ ЦИКЛ
// =====================================================================

let unsubscribeOpenAuth = null;
let unsubscribeWalletAuth = null;

onMounted(() => {
  // console.log('[BaseLayout] Компонент загружен');

  const savedSidebarState = getFromStorage('showWalletSidebar');
  if (savedSidebarState !== null) {
    showWalletSidebar.value = savedSidebarState;
  } else {
    showWalletSidebar.value = false; // по умолчанию закрыт
    setToStorage('showWalletSidebar', false);
  }

  unsubscribeOpenAuth = eventBus.on('open-auth-sidebar', (payload) => {
    showWalletSidebar.value = true;
    setToStorage('showWalletSidebar', true);
    if (payload?.method === 'email') showEmailForm();
  });

  unsubscribeWalletAuth = eventBus.on('request-wallet-auth', async (payload) => {
    showWalletSidebar.value = true;
    setToStorage('showWalletSidebar', true);
    const success = await handleWalletAuth();
    payload?.complete?.(success);
  });
});

onBeforeUnmount(() => {
  unsubscribeOpenAuth?.();
  unsubscribeWalletAuth?.();
  unsubscribeOpenAuth = null;
  unsubscribeWalletAuth = null;
});
</script>

<style scoped>
/*
 * Живая оболочка приложения (TZ §0.3 / §3.1).
 * Контракт: этот scoped + Header/Sidebar — источник правды для shell.
 * layout.css — только legacy/fallback (.app-layout, .main-view); global.css — примитивы страниц.
 * bp: 1199 / 768 / 480 — литералы из контракта.
 */
.app-container {
  display: flex;
  height: 100vh;
  max-width: 100%;
  position: relative;
  background-color: var(--theme-surface);
  overflow: hidden;
}

/*
 * Sidebar position:fixed — резервируем ширину через max-width,
 * иначе контент уедет под панель (C2). Ширины = --sidebar-panel-*.
 */
.main-content {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  max-width: 100%;
  transition: all var(--transition-normal);
  display: flex;
  flex-direction: column;
  padding: 0 var(--spacing-lg) var(--spacing-lg);
  background-color: var(--theme-bg);
  min-height: 100vh;
  overflow-y: auto;
  overflow-x: hidden;
  box-sizing: border-box;
}

/*
 * Flex-колонка: у детей min-width:auto по умолчанию — длинный nowrap/minmax
 * раздувает страницу шире экрана и обрезается справа (iPhone/Samsung).
 */
.main-content > * {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}

/* Сайдбар fixed — резерв ширины только на десктопе/планшете */
@media (min-width: 769px) {
  .main-content:not(.no-right-sidebar) {
    max-width: calc(100% - var(--sidebar-panel-width-narrow));
  }

  .main-content.has-left-sidebar {
    margin-left: var(--sidebar-panel-width-narrow);
  }

  .main-content.has-left-sidebar:not(.no-right-sidebar) {
    max-width: calc(100% - var(--sidebar-panel-width-narrow) - var(--sidebar-panel-width-narrow));
  }
}

@media (min-width: 1200px) {
  .main-content:not(.no-right-sidebar) {
    max-width: calc(100% - var(--sidebar-panel-width));
  }

  .main-content.has-left-sidebar {
    margin-left: var(--sidebar-panel-width);
  }

  .main-content.has-left-sidebar:not(.no-right-sidebar) {
    max-width: calc(100% - var(--sidebar-panel-width) - var(--sidebar-panel-width));
  }
}

@media (max-width: 768px) {
  .main-content {
    padding-left: var(--spacing-sm);
    padding-right: var(--spacing-sm);
    padding-bottom: var(--spacing-sm);
    overflow-x: hidden;
    /* стабильная ширина при появлении/исчезновении вертикального скролла */
    scrollbar-gutter: stable;
  }
}

@media (max-width: 480px) {
  .main-content {
    padding-left: var(--spacing-xs);
    padding-right: var(--spacing-xs);
    padding-bottom: var(--spacing-xs);
  }
}

/*
 * Document-scroll (только ≥769px): рост оболочки с контентом, скролл у окна.
 * Mobile ≤768 — прежний overflow-y:auto у .main-content.
 */
@media (min-width: 769px) {
  .app-container.app-container--document-scroll {
    height: auto;
    min-height: 100vh;
    overflow: visible;
  }

  /* clip, не hidden: иначе блок — контейнер прокрутки без прокрутки, и position: sticky внутри не срабатывает */
  .main-content.main-content--document-scroll {
    overflow-y: visible;
    overflow-x: hidden;
    overflow-x: clip;
  }

  /* Шапка при прокрутке окна уезжает вверх (sticky — только когда прокручивается .main-content) */
  .main-content.main-content--document-scroll > .header {
    position: relative;
  }
}

.main-content.main-content--no-scrollbar {
  scrollbar-width: none;
  scrollbar-gutter: auto;
}

.main-content.main-content--no-scrollbar::-webkit-scrollbar {
  display: none;
}


</style> 