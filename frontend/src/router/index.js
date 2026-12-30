/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 *
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

import { createRouter, createWebHistory, START_LOCATION } from 'vue-router';
import { ensureRuExtraMessages } from '../locales/index.js';
const HomeView = () => import('../views/HomeView.vue');
// Импортируем (пока не созданные) компоненты для подстраниц настроек
const SettingsAiView = () => import('../views/settings/AiSettingsView.vue');
const SettingsSecurityView = () => import('../views/settings/SecuritySettingsView.vue');

import axios from 'axios';
import { setToStorage } from '../utils/storage.js';
import { PERMISSIONS } from './permissions.js';
import { BLOG_FEED_SECTION_SLUGS, LISTINGS_PATH } from '../constants/listingsPath.js';
import { pageMaxScrollTop, pageScroller, scrollPageTo } from '../utils/pageScroll.js';
import {
  ensureScreenAccessLoaded,
  canAccessPath,
  syncScreenAccessRole,
} from '@/composables/useScreenAccess.js';
import {
  ensureActionAccessLoaded,
  syncActionAccessRole,
  hasActionAccess,
} from '@/composables/useActionAccess.js';
import { userId as sessionUserId } from '@/composables/useAuth';

// console.log('router/index.js: Script loaded');

const routes = [
  {
    path: '/',
    name: 'home',
    component: HomeView,
  },
  {
    path: LISTINGS_PATH,
    name: 'blog',
    component: () => import('../views/BlogView.vue'),
  },
  // Старый адрес ленты: ссылки внутри сайта и в старых страницах (полную загрузку переадресует nginx)
  { path: '/blog', redirect: (to) => ({ path: LISTINGS_PATH, query: to.query, hash: to.hash }) },
  {
    path: '/blog/:rest(.*)',
    redirect: (to) => ({ path: `${LISTINGS_PATH}/${to.params.rest}`, query: to.query, hash: to.hash }),
  },
  {
    // Не …/settings — иначе конфликт со slug статьи «settings»
    path: `${LISTINGS_PATH}/feed-settings`,
    name: 'blog-feed-settings',
    component: () => import('../views/BlogFeedSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'blog',
      permissionFallback: 'blog',
    },
  },
  {
    path: `${LISTINGS_PATH}/my-subscriptions`,
    name: 'blog-my-subscriptions',
    component: () => import('../views/BlogMySubscriptionsView.vue'),
    meta: { closeFallback: 'blog' },
  },
  {
    path: `${LISTINGS_PATH}/drafts`,
    name: 'blog-drafts',
    component: () => import('../views/BlogDraftsView.vue'),
    meta: { closeFallback: 'blog' },
  },
  {
    path: `${LISTINGS_PATH}/:slug`,
    name: 'blog-article',
    component: () => import('../views/BlogView.vue'),
  },
  {
    path: '/crm',
    name: 'crm',
    redirect: { name: 'management' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../views/SettingsView.vue'),
    // Добавляем дочерние маршруты
    children: [
      {
        path: '',
        name: 'settings-index',
        redirect: { name: 'management' },
      },
      {
        path: 'ai',
        name: 'settings-ai',
        meta: { closeFallback: 'settings-index' },
        component: SettingsAiView,
      },

      {
        path: 'dle-v2-deploy',
        name: 'settings-dle-v2-deploy',
        component: () => import('../views/settings/DleDeployFormView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security',
          permissionFallback: 'settings-security',
        },
      },
      {
        path: 'security/rpc',
        name: 'settings-security-rpc',
        meta: { closeFallback: 'settings-security' },
        component: () => import('../views/settings/RpcProvidersSettingsView.vue'),
      },
      {
        path: 'security/auth',
        name: 'settings-security-auth',
        meta: { closeFallback: 'settings-security' },
        component: () => import('../views/settings/AuthTokensSettingsView.vue'),
      },
      {
        path: 'security/roles',
        name: 'settings-security-roles',
        component: () => import('../views/settings/UserRolesSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security',
          permissionFallback: 'settings-security',
        },
      },
      {
        path: 'security/integrations',
        name: 'settings-security-integrations',
        component: () => import('../views/settings/IntegrationsHubView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security',
          permissionFallback: 'settings-security',
        },
      },
      {
        path: 'security/integrations/api',
        name: 'settings-security-integrations-api',
        component: () => import('../views/settings/ApiIntegrationsSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/integrations/scan',
        name: 'settings-security-integrations-scan',
        component: () => import('../views/settings/ScanKeysSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/integrations/publish',
        name: 'settings-security-integrations-publish',
        component: () => import('../views/settings/SitePublishTokenSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/integrations/email',
        name: 'email-settings',
        component: () => import('@/views/settings/AI/EmailSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/integrations/telegram',
        name: 'telegram-settings',
        component: () => import('@/views/settings/AI/TelegramSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/integrations/vpn',
        name: 'vpn-settings',
        component: () => import('@/views/settings/AI/VpnSettingsView.vue'),
        meta: {
          permission: PERMISSIONS.MANAGE_SETTINGS,
          closeFallback: 'settings-security-integrations',
          permissionFallback: 'settings-security-integrations',
        },
      },
      {
        path: 'security/roles/messages',
        redirect: { name: 'settings-security-roles', query: { tab: 'messages' } },
      },
      {
        path: 'security/roles/screens',
        redirect: { name: 'settings-security-roles', query: { tab: 'screens' } },
      },
      {
        path: 'security/roles/ai-agent',
        redirect: { name: 'settings-security-roles', query: { tab: 'ai' } },
      },
      {
        path: 'security',
        name: 'settings-security',
        meta: { closeFallback: 'settings-index' },
        component: SettingsSecurityView,
      },
      {
        path: 'interface',
        name: 'settings-interface',
        redirect: { name: 'vds-management', query: { tab: 'hosting' } },
      },
      {
        path: 'webssh',
        redirect: { name: 'webssh-settings' },
      },
      {
        path: 'updates',
        name: 'settings-updates',
        component: () => import('@/views/settings/UpdatesSettingsView.vue'),
        meta: { closeFallback: 'settings-index' },
      },
      {
        path: 'telegram',
        redirect: { name: 'telegram-settings' },
      },
      {
        path: 'email',
        redirect: { name: 'email-settings' },
      },
      {
        path: 'sidebar',
        name: 'settings-sidebar',
        component: () => import('@/views/settings/SidebarSettingsView.vue'),
        meta: { closeFallback: 'settings-index' },
        redirect: { name: 'settings-sidebar-text' },
        children: [
          {
            path: 'text',
            name: 'settings-sidebar-text',
            component: () => import('@/views/settings/SidebarTextSettingsTab.vue'),
            meta: { closeFallback: 'settings-index' },
          },
          {
            path: 'languages',
            name: 'settings-sidebar-languages',
            component: () => import('@/views/settings/SidebarLanguagesSettingsTab.vue'),
            meta: { closeFallback: 'settings-index' },
          },
          {
            path: 'auth',
            name: 'settings-sidebar-auth',
            component: () => import('@/views/settings/SidebarAuthMethodsSettingsTab.vue'),
            meta: { closeFallback: 'settings-index' },
          },
          {
            path: 'buttons',
            name: 'settings-sidebar-buttons',
            component: () => import('@/views/settings/SidebarButtonsSettingsTab.vue'),
            meta: { closeFallback: 'settings-index' },
          },
          {
            path: 'regions',
            name: 'settings-sidebar-regions',
            component: () => import('@/views/settings/RegionSettingsView.vue'),
            meta: {
              permission: PERMISSIONS.MANAGE_SETTINGS,
              closeFallback: 'settings-index',
              permissionFallback: 'settings-index',
            },
          },
        ],
      },
      {
        path: 'sidebar-notice',
        redirect: { name: 'settings-sidebar-text' },
      },
      {
        path: 'regions',
        redirect: { name: 'settings-sidebar-regions' },
      },
    ],
  },
  {
    path: '/settings/ai/openai',
    name: 'openai-settings',
    component: () => import('@/views/settings/AI/OpenAISettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/deepseek',
    name: 'deepseek-settings',
    component: () => import('@/views/settings/AI/DeepSeekSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/qwencloud',
    name: 'qwencloud-settings',
    component: () => import('@/views/settings/AI/QwenCloudSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/grok',
    name: 'grok-settings',
    component: () => import('@/views/settings/AI/GrokSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/translation',
    name: 'ai-translation-settings',
    component: () => import('@/views/settings/AI/AiTranslationSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/vpn',
    redirect: { name: 'vpn-settings' },
  },
  {
    path: '/settings/ai/ollama',
    name: 'ollama-settings',
    component: () => import('@/views/settings/AI/OllamaSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/security/database',
    name: 'database-settings',
    component: () => import('@/views/settings/AI/DatabaseSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-security',
      permissionFallback: 'settings-security',
    },
  },
  {
    path: '/settings/ai/database',
    redirect: { name: 'database-settings' },
  },
  {
    path: '/settings/ai/assistant',
    name: 'ai-assistant-settings',
    component: () => import('@/views/settings/AI/AiAssistantSettings.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/orchestrator',
    name: 'ai-orchestrator-settings',
    component: () => import('@/views/settings/AI/AiOrchestratorSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/broadcast-agent',
    name: 'ai-broadcast-agent-settings',
    component: () => import('@/views/settings/AI/AiBroadcastAgentSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/conference-agent',
    name: 'ai-conference-agent-settings',
    component: () => import('@/views/settings/AI/AiConferenceAgentSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/site-parser',
    name: 'ai-site-parser-settings',
    component: () => import('@/views/settings/AI/AiSiteParserSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/agent-access',
    name: 'ai-agent-access-settings',
    redirect: { name: 'settings-security-roles', query: { tab: 'ai' } },
  },
  {
    path: '/settings/ai/voice-call',
    name: 'ai-voice-call-settings',
    component: () => import('@/views/settings/AI/AiVoiceCallSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/ai/rag',
    name: 'ai-rag-settings',
    component: () => import('@/views/settings/AI/AiRagSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_SETTINGS,
      closeFallback: 'settings-ai',
      permissionFallback: 'settings-ai',
    },
  },
  {
    path: '/settings/interface/webssh',
    name: 'webssh-settings',
    component: () => import('@/views/settings/Interface/InterfaceWebSshView.vue'),
    meta: { requiresAuth: true, closeFallback: '/vds?tab=hosting' },
  },
  {
    path: '/tables',
    name: 'tables-list',
    meta: { closeFallback: 'crm' },
    component: () => import('../views/tables/TablesListView.vue'),
  },
  {
    path: '/tables/create',
    name: 'create-table',
    meta: { closeFallback: 'tables-list' },
    component: () => import('../views/tables/CreateTableView.vue'),
  },
  {
    path: '/tables/:id',
    name: 'user-table-view',
    meta: { closeFallback: 'tables-list' },
    component: () => import('../views/tables/TableView.vue'),
    props: true,
  },
  {
    path: '/tables/:id/edit',
    name: 'edit-table',
    meta: { closeFallback: 'tables-list' },
    component: () => import('../views/tables/EditTableView.vue'),
    props: true,
  },
  {
    path: '/tables/:id/delete',
    name: 'delete-table',
    meta: { closeFallback: 'tables-list' },
    component: () => import('../views/tables/DeleteTableView.vue'),
    props: true,
  },
  {
    path: '/book-call',
    name: 'voice-call-booking',
    component: () => import('../views/chat/VoiceCallBookingView.vue'),
    meta: { closeFallback: 'home' },
  },
  {
    path: '/contacts/new',
    redirect: { name: 'contact-profile', params: { id: 'new' } },
  },
  {
    path: '/contacts/:id',
    component: () => import('../views/contacts/ContactDetailsLayout.vue'),
    props: true,
    children: [
      {
        path: '',
        name: 'contact-details',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/ContactChatView.vue'),
      },
      {
        path: 'profile',
        name: 'contact-profile',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/ContactProfileView.vue'),
      },
      {
        path: 'media',
        name: 'contact-media',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/ProfileMediaView.vue'),
      },
      {
        path: 'orders',
        name: 'contact-orders',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/ContactOrdersView.vue'),
      },
      {
        path: 'cart',
        name: 'contact-cart',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/ContactCartView.vue'),
      },
      {
        path: 'conference',
        component: () => import('../views/contacts/ConferenceSectionLayout.vue'),
        meta: { permission: PERMISSIONS.EDIT_CONTACTS },
        children: [
          {
            path: '',
            name: 'contact-conference',
            meta: { closeFallback: 'contacts-list' },
            component: () => import('../views/contacts/ConferenceSettingsView.vue'),
          },
          {
            path: 'schedule',
            name: 'contact-conference-schedule',
            meta: { closeFallback: 'contact-conference' },
            component: () => import('../views/contacts/VoiceCallScheduleView.vue'),
          },
          {
            path: 'create',
            name: 'contact-conference-create',
            meta: { editorOnly: true, closeFallback: 'contact-conference' },
            component: () => import('../views/contacts/ConferenceCallFormView.vue'),
          },
          {
            path: 'agent',
            name: 'contact-conference-agent',
            redirect: { name: 'ai-conference-agent-settings' },
          },
          {
            path: 'live/:sessionId',
            name: 'contact-conference-live',
            meta: { closeFallback: 'contact-conference' },
            component: () => import('../views/contacts/ConferenceLiveView.vue'),
          },
        ],
      },
    ],
  },
  {
    path: '/contacts/:id/delete',
    name: 'contact-delete-confirm',
    component: () => import('../views/contacts/ContactDeleteConfirm.vue'),
    props: true,
    meta: { permission: PERMISSIONS.DELETE_USER_DATA },
  },
  {
    path: '/conferences',
    component: () => import('../views/contacts/ConferenceHubLayout.vue'),
    meta: { permission: PERMISSIONS.EDIT_CONTACTS },
    children: [
      {
        // TZ_CALL_SYSTEM: хаб не отдельный inbox — в «Личные звонки»; ?ids= → календарь
        path: '',
        name: 'hub-conferences',
        meta: { closeFallback: 'personal-calls' },
        redirect: (to) => {
          const ids = String(to.query.ids || '')
            .split(',')
            .map((s) => Number(String(s).trim()))
            .filter((n) => Number.isInteger(n) && n > 0)
            .slice(0, 3);
          if (ids.length) {
            return { name: 'contacts-calls-calendar', query: { ids: ids.join(',') } };
          }
          return { name: 'personal-calls' };
        },
      },
      {
        path: 'schedule',
        name: 'hub-conference-schedule',
        meta: { closeFallback: 'personal-calls' },
        redirect: () => {
          const id = sessionUserId?.value;
          if (id != null && id !== '') {
            return {
              name: 'contact-conference-schedule',
              params: { id: String(id) },
            };
          }
          return { name: 'personal-calls' };
        },
      },
      {
        path: ':sessionId',
        name: 'hub-conference',
        meta: { closeFallback: 'personal-calls' },
        component: () => import('../views/contacts/ConferenceHubSettingsView.vue'),
      },
      {
        path: ':sessionId/agent',
        name: 'hub-conference-agent',
        redirect: (to) => ({
          name: 'ai-conference-agent-settings',
          query: { from: String(to.params.sessionId || '') },
        }),
      },
      {
        path: ':sessionId/live',
        name: 'hub-conference-live',
        meta: { closeFallback: 'personal-calls' },
        component: () => import('../views/contacts/ConferenceLiveView.vue'),
      },
    ],
  },
  {
    path: '/contacts-list',
    name: 'contacts-list',
    component: () => import('../views/ContactsView.vue'),
    meta: { permission: PERMISSIONS.VIEW_CONTACTS, closeFallback: 'crm' },
  },
  {
    path: '/contacts-list/import',
    name: 'contacts-import',
    meta: {
      permission: PERMISSIONS.EDIT_CONTACTS,
      closeFallback: 'contacts-list',
    },
    component: () => import('../views/contacts/ContactImportView.vue'),
  },
  {
    path: '/contacts-list/parser',
    name: 'contacts-site-parser',
    redirect: (to) => ({
      name: 'ai-site-parser-settings',
      query: to.query,
    }),
  },
  {
    path: '/contacts-list/parser/report',
    name: 'contacts-parse-propose-report',
    component: () => import('../views/contacts/ContactParseProposeReportView.vue'),
    meta: {
      permission: PERMISSIONS.EDIT_CONTACTS,
      closeFallback: 'ai-site-parser-settings',
      permissionFallback: 'contacts-list',
    },
  },
  {
    path: '/contacts-list/broadcast',
    component: () => import('../views/contacts/BroadcastLayout.vue'),
    meta: {
      permission: PERMISSIONS.BROADCAST,
    },
    children: [
      {
        path: '',
        name: 'contacts-broadcast',
        meta: { closeFallback: 'contacts-list' },
        component: () => import('../views/contacts/BroadcastCreateView.vue'),
      },
      {
        path: 'agent',
        name: 'contacts-broadcast-agent',
        redirect: (to) => ({
          name: 'ai-broadcast-agent-settings',
          query: to.query,
        }),
      },
      {
        path: 'analytics',
        name: 'contacts-broadcast-analytics',
        meta: { closeFallback: 'contacts-broadcast' },
        component: () => import('../views/contacts/BroadcastAnalyticsView.vue'),
      },
      {
        path: 'history',
        name: 'contacts-broadcast-history',
        meta: { closeFallback: 'contacts-broadcast' },
        component: () => import('../views/contacts/BroadcastHistoryView.vue'),
      },
      {
        path: 'history/:id',
        name: 'contacts-broadcast-campaign',
        meta: { closeFallback: 'contacts-broadcast-history' },
        component: () => import('../views/contacts/BroadcastCampaignDetailView.vue'),
      },
    ],
  },
  {
    path: '/admin-chat/:adminId',
    name: 'admin-chat',
    component: () => import('../views/AdminChatView.vue'),
    meta: { permission: PERMISSIONS.CHAT_WITH_ADMINS, closeFallback: 'personal-messages' },
  },
  {
    path: '/personal-messages',
    name: 'personal-messages',
    component: () => import('../views/PersonalMessagesView.vue'),
    meta: { permission: PERMISSIONS.CHAT_WITH_ADMINS, closeFallback: 'crm' },
  },
  {
    path: '/personal-calls',
    name: 'personal-calls',
    component: () => import('../views/PersonalCallsView.vue'),
    meta: { permission: PERMISSIONS.PERSONAL_CALLS, closeFallback: 'crm' },
  },
  {
    path: '/inbound-calls',
    name: 'inbound-calls',
    component: () => import('../views/InboundCallsView.vue'),
    meta: { requiresAuth: true, editorOnly: true, closeFallback: 'contacts-list' },
  },
  {
    path: '/contacts-list/calls/calendar',
    name: 'contacts-calls-calendar',
    component: () => import('../views/contacts/CallsCalendarView.vue'),
    meta: {
      anyPermission: [PERMISSIONS.SCHEDULE_CALLS],
      closeFallback: 'contacts-list',
    },
  },

  {
    path: '/settings/ai/telegram',
    redirect: { name: 'telegram-settings' },
  },
  {
    path: '/settings/ai/email',
    redirect: { name: 'email-settings' },
  },
  {
    path: '/content',
    name: 'content-list',
    meta: { closeFallback: 'crm' },
    component: () => import('../views/content/ContentListView.vue'),
  },
  {
    path: '/content/moderation',
    name: 'content-moderation',
    component: () => import('../views/content/ModerationQueueView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-list',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/traffic',
    name: 'content-traffic',
    component: () => import('../views/content/TrafficAnalyticsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-list',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/media',
    name: 'content-media',
    component: () => import('../views/content/ContentMediaLibraryView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-list',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/store',
    name: 'content-store',
    component: () => import('../views/content/StoreCatalogEditorView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'crm',
      permissionFallback: 'crm-store',
    },
  },
  {
    path: '/content/store/settings',
    name: 'content-store-settings',
    component: () => import('../views/content/StoreSettingsView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'crm',
      permissionFallback: 'crm-store',
    },
  },
  {
    path: '/content/store/sections',
    name: 'content-store-sections',
    component: () => import('../views/content/StoreSectionsManageView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-store',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/store/sections/new',
    name: 'content-store-section-new',
    component: () => import('../views/content/StoreSectionEditView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-store-sections',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/store/sections/:id',
    name: 'content-store-section-edit',
    component: () => import('../views/content/StoreSectionEditView.vue'),
    meta: {
      permission: PERMISSIONS.MANAGE_LEGAL_DOCS,
      closeFallback: 'content-store-sections',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/store/product/new',
    name: 'content-store-product-new',
    component: () => import('../views/content/StoreProductEditView.vue'),
    meta: {
      anyPermission: [PERMISSIONS.MANAGE_LEGAL_DOCS, PERMISSIONS.CREATE_OWN_ARTICLES],
      closeFallback: 'content-store',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/content/store/product/:id',
    name: 'content-store-product-edit',
    component: () => import('../views/content/StoreProductEditView.vue'),
    meta: {
      anyPermission: [PERMISSIONS.MANAGE_LEGAL_DOCS, PERMISSIONS.CREATE_OWN_ARTICLES],
      closeFallback: 'content-store',
      permissionFallback: 'content-list',
    },
  },
  {
    path: '/crm/store',
    name: 'crm-store',
    component: () => import('../views/crm/StoreOrdersView.vue'),
    meta: { permission: PERMISSIONS.VIEW_CRM, closeFallback: 'crm', permissionFallback: 'crm' },
  },
  {
    path: '/store',
    name: 'storefront',
    component: () => import('../views/store/StorefrontView.vue'),
    meta: { closeFallback: 'home' },
  },
  {
    path: '/store/cart',
    name: 'store-cart',
    component: () => import('../views/store/StoreCartView.vue'),
    meta: { closeFallback: 'storefront' },
  },
  {
    path: '/store/pay/:id',
    name: 'store-pay',
    component: () => import('../views/store/StorePayView.vue'),
    meta: { closeFallback: 'store-cart' },
  },
  {
    path: '/store/s/:slug',
    name: 'store-section',
    component: () => import('../views/store/StorefrontView.vue'),
    props: true,
    meta: { closeFallback: 'storefront' },
  },
  {
    path: '/store/:id',
    name: 'store-product',
    component: () => import('../views/store/StoreProductView.vue'),
    meta: { closeFallback: 'storefront' },
  },
  {
    path: '/content/templates',
    name: 'content-templates',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/TemplatesListView.vue'),
  },
  {
    path: '/content/published',
    name: 'content-published',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/PublishedListView.vue'),
  },
  {
    path: '/content/published/:slug',
    name: 'content-published-slug',
    meta: { closeFallback: 'content-published' },
    component: () => import('../views/content/PublishedPageView.vue'),
  },
  {
    path: '/content/internal',
    name: 'content-internal',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/InternalListView.vue'),
  },
  {
    path: '/content/create',
    name: 'content-create',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/ContentPageView.vue'),
  },
  {
    path: '/content/settings',
    name: 'content-settings',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/ContentSettingsView.vue'),
  },
  {
    path: '/content/system-messages/table',
    name: 'content-system-messages-table',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/system-messages/SystemMessagesTableView.vue'),
  },
  {
    path: '/content/page/:id',
    name: 'page-view',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/PageView.vue'),
  },
  {
    path: '/public/page/:id',
    name: 'public-page-view',
    meta: { closeFallback: 'content-list' },
    component: () => import('../views/content/PublicPageView.vue'),
  },
  {
    path: '/management',
    name: 'management',
    meta: { closeFallback: 'home' },
    component: () => import('../views/ManagementView.vue'),
  },
  {
    path: '/demo/contacts',
    name: 'demo-contacts',
    component: () => import('../views/ContactsView.vue'),
    props: { demoMode: true },
    meta: { closeFallback: 'management' },
  },
  {
    path: '/demo/tables',
    name: 'demo-tables',
    component: () => import('../views/tables/TablesListView.vue'),
    props: { demoMode: true },
    meta: { closeFallback: 'management' },
  },
  {
    path: '/demo/vds',
    name: 'demo-vds',
    component: () => import('../views/VdsManagementView.vue'),
    props: { demoMode: true },
    meta: { closeFallback: 'management' },
  },
  {
    path: '/demo',
    component: () => import('../views/SettingsView.vue'),
    children: [
      {
        path: 'ai',
        name: 'demo-ai',
        component: () => import('../views/settings/AiSettingsView.vue'),
        props: { demoMode: true },
        meta: { closeFallback: 'management' },
      },
      {
        path: 'security',
        name: 'demo-security',
        component: () => import('../views/settings/SecuritySettingsView.vue'),
        props: { demoMode: true },
        meta: { closeFallback: 'management' },
      },
      {
        path: 'sidebar',
        name: 'demo-sidebar',
        component: () => import('../views/settings/SidebarSettingsView.vue'),
        props: { demoMode: true },
        redirect: { name: 'demo-sidebar-text' },
        meta: { closeFallback: 'management' },
        children: [
          {
            path: 'text',
            name: 'demo-sidebar-text',
            component: () => import('../views/settings/SidebarTextSettingsTab.vue'),
            props: { demoMode: true },
          },
          {
            path: 'languages',
            name: 'demo-sidebar-languages',
            component: () => import('../views/settings/SidebarLanguagesSettingsTab.vue'),
            props: { demoMode: true },
          },
          {
            path: 'auth',
            name: 'demo-sidebar-auth',
            component: () => import('../views/settings/SidebarAuthMethodsSettingsTab.vue'),
            props: { demoMode: true },
          },
          {
            path: 'buttons',
            name: 'demo-sidebar-buttons',
            component: () => import('../views/settings/SidebarButtonsSettingsTab.vue'),
            props: { demoMode: true },
          },
        ],
      },
      {
        path: 'updates',
        name: 'demo-updates',
        component: () => import('../views/settings/UpdatesSettingsView.vue'),
        props: { demoMode: true },
        meta: { closeFallback: 'management' },
      },
    ],
  },
  {
    path: '/management/dle',
    name: 'management-dle',
    meta: { closeFallback: 'management' },
    component: () => import('../views/smartcontracts/DleManagementView.vue'),
  },
  {
    path: '/management/dle-management',
    redirect: { name: 'management-dle' },
  },
  {
    path: '/management/dle-blocks',
    name: 'management-dle-blocks',
    meta: { closeFallback: 'management' },
    component: () => import('../views/smartcontracts/DleBlocksManagementView.vue'),
  },
  {
    path: '/management/proposals',
    name: 'management-proposals',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/DleProposalsView.vue'),
  },
  {
    path: '/management/create-proposal',
    name: 'management-create-proposal',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/CreateProposalView.vue'),
  },
  {
    path: '/management/add-module',
    name: 'management-add-module',
    component: () => import('../views/smartcontracts/AddModuleFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/transfer-tokens',
    name: 'management-transfer-tokens',
    component: () => import('../views/smartcontracts/TransferTokensFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/dle-core-op',
    name: 'management-dle-core-op',
    component: () => import('../views/smartcontracts/DleCoreOpFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/remove-module',
    name: 'management-remove-module',
    component: () => import('../views/smartcontracts/RemoveModuleFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/module-bridge-op',
    name: 'management-module-bridge-op',
    component: () => import('../views/smartcontracts/ModuleBridgeOpFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/treasury-bridge-op',
    name: 'management-treasury-bridge-op',
    component: () => import('../views/smartcontracts/TreasuryBridgeOpFormView.vue'),
    meta: { closeFallback: 'management-create-proposal' },
  },
  {
    path: '/management/modules',
    name: 'management-modules',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/ModulesView.vue'),
  },
  // {
  //   path: '/management/multisig',
  //   name: 'management-multisig',
  //   component: () => import('../views/smartcontracts/DleMultisigView.vue'),
  //   meta: { requiresAuth: true }
  // },

  {
    path: '/management/analytics',
    name: 'management-analytics',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/AnalyticsView.vue'),
  },
  {
    path: '/management/history',
    name: 'management-history',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/HistoryView.vue'),
  },
  {
    path: '/management/settings',
    name: 'management-settings',
    meta: { closeFallback: 'management-dle-blocks' },
    component: () => import('../views/smartcontracts/SettingsView.vue'),
  },
  {
    path: '/vds',
    name: 'vds-management',
    component: () => import('../views/VdsManagementView.vue'),
    meta: { permission: PERMISSIONS.MANAGE_SETTINGS, closeFallback: 'management' },
  },
  {
    path: '/connect-wallet',
    name: 'connect-wallet',
    component: () => import('../views/ConnectWalletView.vue'),
  },
  {
    path: '/conference',
    component: () => import('../views/contacts/ConferenceParticipantLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      {
        path: 'live/:sessionId',
        name: 'conference-participant-live',
        component: () => import('../views/contacts/ConferenceLiveView.vue'),
        meta: { requiresAuth: true, closeFallback: 'contacts-list' },
      },
    ],
  },
  {
    path: '/conference/join',
    name: 'conference-join',
    component: () => import('../views/ConferenceJoinView.vue'),
  },
  {
    path: '/login-link',
    name: 'login-link',
    component: () => import('../views/LoginLinkView.vue'),
  },
  {
    path: '/groups',
    name: 'groups',
    meta: { closeFallback: 'crm' },
    component: () => import('../views/groups/GroupsView.vue'),
  },
];

const SCROLL_RESTORE_TIMEOUT_MS = 2500;
/** Тот же адрес, но другой экран: страница списка, форма карточки лизинга (&add=1) — сверху */
const SCREEN_QUERY_KEYS = ['page', 'add'];

/** «Назад» в асинхронную ленту: ждём, пока страница дорастёт до сохранённой позиции. */
function waitForScrollHeight(top) {
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => {
      if (pageMaxScrollTop() >= top || Date.now() - started > SCROLL_RESTORE_TIMEOUT_MS) resolve();
      else requestAnimationFrame(check);
    };
    check();
  });
}

/** Прокрутка .main-content по записям истории (окно роутер запоминает сам) */
const mainScrollTops = new Map();
let currentHistoryPosition = null;

/**
 * Новая страница — сверху; «Назад» / «Вперёд» — где был; смена фильтров на том же адресе — без сброса.
 * Исключения: meta.keepScroll у маршрута; router.push({ …, state: { resetScroll: true } }) — сверху на том же адресе.
 */
const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) {
      const inMain = Boolean(pageScroller());
      const top = inMain ? mainScrollTops.get(window.history.state?.position) || 0 : savedPosition.top || 0;
      return waitForScrollHeight(top).then(() => {
        if (!pageScroller()) return savedPosition;
        scrollPageTo(top);
        return false;
      });
    }
    if (to.hash && pageScroller()) {
      document.querySelector(to.hash)?.scrollIntoView();
      return false;
    }
    if (to.hash) return { el: to.hash };
    if (to.meta.keepScroll) return false;
    const sameScreen = to.path === from.path
      && !window.history.state?.resetScroll
      && SCREEN_QUERY_KEYS.every((k) => to.query[k] === from.query[k]);
    if (sameScreen) return false;
    scrollPageTo(0);
    return { top: 0 };
  },
});

router.beforeEach(() => {
  const el = pageScroller();
  if (el && currentHistoryPosition != null) mainScrollTops.set(currentHistoryPosition, el.scrollTop);
});

router.afterEach(() => {
  currentHistoryPosition = window.history.state?.position ?? null;
});

/** Обходятся основной частью переводов ru — на первом заходе служебную не ждём (LOCALE_SPLIT в vite.config.js) */
const CORE_LOCALE_ROUTES = new Set([
  'home',
  'blog',
  'blog-article',
  'storefront',
  'store-section',
  'store-product',
  'content-published',
  'content-published-slug',
]);

/** Карточка /contacts/:id/* без hard permission — не держим белый экран на API прав (как CORE). */
function isSoftOpenContactPath(to) {
  if (!String(to.path || '').startsWith('/contacts/')) return false;
  return !to.matched.some(
    (r) => r.meta?.permission || r.meta?.anyPermission || r.meta?.requiresAuth || r.meta?.editorOnly
  );
}

function isSoftOpenRoute(to) {
  return CORE_LOCALE_ROUTES.has(to.name) || isSoftOpenContactPath(to);
}

router.beforeEach(async (to, from) => {
  if (from === START_LOCATION && isSoftOpenRoute(to)) {
    // Не блокируем первый кадр; служебные ru догрузятся в фоне
    ensureRuExtraMessages().catch(() => {});
    return;
  }
  await ensureRuExtraMessages().catch(() => {});
});

function isOwnContactScreen(to, meOverride) {
  const id = to.params?.id;
  const me = meOverride ?? sessionUserId?.value;
  if (me == null || id == null || id === 'new') return false;
  if (String(id).startsWith('guest_')) return false;
  if (String(id) !== String(me)) return false;
  return (
    to.name === 'contact-details' ||
    to.name === 'contact-profile' ||
    to.name === 'contact-orders' ||
    to.name === 'contact-cart' ||
    to.name === 'contact-conference' ||
    to.name === 'contact-conference-schedule' ||
    to.name === 'contact-conference-live'
  );
}

async function syncAccessRoles(role) {
  await Promise.all([syncScreenAccessRole(role), syncActionAccessRole(role)]);
}

// console.log('router/index.js: Router created');

// Защита маршрутов — meta.permission / meta.requiresAuth + матрица экранов по роли
router.beforeEach(async (to, from, next) => {
  if (!to.matched.length) {
    return next({ name: 'home' });
  }

  const feedSectionSlug = String(to.params?.slug || '');
  if (to.name === 'blog-article' && BLOG_FEED_SECTION_SLUGS.has(feedSectionSlug)) {
    return next({
      name: 'blog',
      query: { ...to.query, section: feedSectionSlug },
      hash: to.hash,
      replace: true,
    });
  }

  const requiredPermission = to.meta?.permission;
  const anyPermission = Array.isArray(to.meta?.anyPermission) ? to.meta.anyPermission : null;
  const requiresAuth = to.meta?.requiresAuth;
  const editorOnly = to.matched.some((r) => r.meta?.editorOnly);

  // Публичные + карточка контакта без hard permission: права в фоне, экран сразу.
  // Закрытые экраны (permission / auth / conference) по-прежнему ждут API.
  if (
    isSoftOpenRoute(to) &&
    !requiredPermission &&
    !anyPermission &&
    !requiresAuth &&
    !editorOnly
  ) {
    ensureScreenAccessLoaded().catch(() => {});
    ensureActionAccessLoaded().catch(() => {});
    return next();
  }

  try {
    await Promise.all([ensureScreenAccessLoaded(), ensureActionAccessLoaded()]);
    // Маршруты с permission (admin-chat и т.п.) сначала синхронизируют роль ниже —
    // иначе устаревший кэш матрицы режет /admin-chat/:id до syncScreenAccessRole.
    if (
      !canAccessPath(to.path) &&
      !requiredPermission &&
      !anyPermission &&
      !requiresAuth &&
      !editorOnly
    ) {
      console.log('[Router] Экран скрыт матрицей ролей:', to.path);
      if (isOwnContactScreen(to, sessionUserId?.value)) {
        return next();
      }
      if (to.meta?.permissionFallback) {
        return next({ name: to.meta.permissionFallback });
      }
      return next({ name: 'home' });
    }

    if (!requiredPermission && !anyPermission && !requiresAuth && !editorOnly) {
      if (to.path.startsWith('/management/')) {
        const response = await axios.get('/auth/check');
        if (response.data?.authenticated && response.data.userAccessLevel) {
          const role = response.data.userAccessLevel.level;
          if (role === 'readonly' || role === 'editor' || role === 'user') {
            await syncAccessRoles(role);
          }
        }
      } else if (sessionUserId?.value) {
        // /blog, /store и др. без meta.permission — иначе caps остаются guest после логина
        try {
          const response = await axios.get('/auth/check');
          if (response.data?.authenticated && response.data.userAccessLevel) {
            const role = response.data.userAccessLevel.level;
            if (role === 'readonly' || role === 'editor' || role === 'user') {
              await syncAccessRoles(role);
            }
          }
        } catch (_) {
          /* ignore */
        }
      }
      return next();
    }

    const response = await axios.get('/auth/check');
    const authData = response.data;

    if (!authData.authenticated) {
      console.log('[Router] Доступ запрещен: требуется авторизация для', to.path);
      if (to.meta?.permissionFallback) {
        return next({ name: to.meta.permissionFallback });
      }
      return next({ name: 'home' });
    }

    const userAccessLevel = authData.userAccessLevel;
    let userRole = 'user';
    if (userAccessLevel?.level === 'readonly') {
      userRole = 'readonly';
    } else if (userAccessLevel?.level === 'editor') {
      userRole = 'editor';
    }

    await syncAccessRoles(userRole);

    if (!canAccessPath(to.path)) {
      if (isOwnContactScreen(to, authData.userId ?? sessionUserId?.value)) {
        return next();
      }
      return next({ name: 'home' });
    }

    if (editorOnly && userRole !== 'editor') {
      const contactId = to.params?.id;
      if (contactId) {
        return next({ name: 'contact-conference', params: { id: contactId } });
      }
      return next({ name: 'home' });
    }

    if (isOwnContactScreen(to, authData.userId ?? sessionUserId?.value)) {
      return next();
    }

    if (requiresAuth && !requiredPermission && !anyPermission) {
      return next();
    }

    if (!requiredPermission && !anyPermission) {
      return next();
    }

    if (!userAccessLevel) {
      console.log('[Router] Доступ запрещен: нет данных об уровне доступа');
      if (to.meta?.permissionFallback) {
        return next({ name: to.meta.permissionFallback });
      }
      return next({ name: 'home' });
    }

    const permissionOk = anyPermission
      ? anyPermission.some((p) => hasActionAccess(p))
      : hasActionAccess(requiredPermission);

    if (!permissionOk) {
      const level = userAccessLevel?.level;
      const governanceFallback =
        requiredPermission === PERMISSIONS.GOVERNANCE_PROPOSAL &&
        userAccessLevel?.hasAccess &&
        (level === 'readonly' || level === 'editor');
      if (!governanceFallback) {
        console.log(
          `[Router] Доступ запрещен: роль ${userRole} не имеет права`,
          anyPermission || requiredPermission
        );
        if (to.meta?.permissionFallback) {
          return next({ name: to.meta.permissionFallback });
        }
        return next({ name: 'home' });
      }
    }

    next();
  } catch (error) {
    console.error('[Router] Ошибка проверки прав:', error);
    return next({ name: 'home' });
  }
});

router.afterEach(() => {
  // Всегда закрываем сайдбар при переходе на любую страницу
  setToStorage('showWalletSidebar', false);
});

export default router;
