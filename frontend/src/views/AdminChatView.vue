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
  <BaseLayout>
    <div class="admin-chat-page">
    <div class="admin-chat-header page-with-close">
      <PageCloseButton :fallback="{ name: 'personal-messages' }" />
      <span>{{ chatTitle }}</span>
    </div>

    <div v-if="conferenceId" class="conference-invite">
      <div class="conference-invite-text">
        <strong>{{ t('contacts.conference.participant.inviteTitle') }}</strong>
        <span>{{ t('contacts.conference.participant.inviteHint') }}</span>
      </div>
      <div class="conference-invite-actions">
        <div class="conference-invite-buttons">
          <el-button
            type="primary"
            :loading="joining"
            :disabled="declining || (needsPolicyConsent && !policyAccepted)"
            @click="startConference"
          >
            {{ t('conferenceInvite.join') }}
          </el-button>
          <el-button :loading="declining" :disabled="joining" @click="declineConference">
            {{ t('conferenceInvite.dismiss') }}
          </el-button>
        </div>
        <label v-if="needsPolicyConsent" class="conference-consent">
          <input v-model="policyAccepted" type="checkbox" />
          <span>{{ t('auth.consent.prefix') }}</span>
          <a :href="privacyDocsUrl" target="_blank" rel="noopener noreferrer" @click.stop>
            {{ t('auth.consent.link') }}
          </a>
        </label>
      </div>
    </div>
    
    <div v-if="isLoadingMessages" class="loading-container">
      <div class="loading">{{ t('chat.loadingMessages') }}</div>
    </div>
    
    <div v-else class="chat-panel" :class="{ 'with-invite': conferenceId }">
      <ChatInterface
        embedded
        :messages="messages"
        :attachments="chatAttachments"
        :newMessage="chatNewMessage"
        :isLoading="isLoadingMessages"
        :canSend="true"
        :canGenerateAI="false"
        :canSelectMessages="false"
        :isPrivateChat="true"
        :currentUserId="currentUserId"
        @send-message="handleSendMessage"
        @update:newMessage="val => chatNewMessage = val"
        @update:attachments="val => chatAttachments = val"
        @load-more="loadMessages"
      />
    </div>
    </div>
  </BaseLayout>
</template>

<script setup>
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import BaseLayout from '../components/BaseLayout.vue';
import PageCloseButton from '@/components/PageCloseButton.vue';
import ChatInterface from '../components/ChatInterface.vue';
import { getPrivateMessages, sendPrivateMessage, getPrivateConversations, markPrivateMessagesAsRead } from '../services/messagesService.js';
import { useAuthContext } from '@/composables/useAuth';
import { usePermissions } from '@/composables/usePermissions';
import conferenceService from '@/services/conferenceService';
import websocketServiceModule from '@/services/websocketService';
import { getPrivacyDocsUrl } from '@/constants/publishedDocs';
import { declineConferenceInvite, isConferenceInviteDismissed } from '@/utils/conferenceInvites';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { userId } = useAuthContext();
const { isEditor } = usePermissions();
const { websocketService } = websocketServiceModule;

const adminId = computed(() => route.params.adminId);
// null — список приглашений не загрузился; тогда верим ?conference= из письма
const myInvites = ref(null);
const peerName = ref('');
const conferenceInvite = computed(() => {
  const queryId = Number(route.query.conference);
  const hasQuery = Number.isInteger(queryId) && queryId > 0;
  if (myInvites.value === null) {
    return hasQuery ? { id: queryId, status: null } : null;
  }
  const host = Number(adminId.value);
  const match = hasQuery
    ? myInvites.value.find((i) => Number(i.id) === queryId)
    : myInvites.value.find((i) => Number(i.host_id) === host);
  return match && !isConferenceInviteDismissed(match.id) ? match : null;
});
const conferenceId = computed(() => conferenceInvite.value?.id || null);
const currentUserId = computed(() => userId.value);
const needsPolicyConsent = computed(() => !isEditor.value);
const chatTitle = computed(() => {
  if (peerName.value) {
    return t('chat.privateChatWith', { name: peerName.value });
  }
  return t('chat.privateChat');
});
const messages = ref([]);
const chatAttachments = ref([]);
const chatNewMessage = ref('');
const isLoadingMessages = ref(false);
const joining = ref(false);
const declining = ref(false);
const policyAccepted = ref(false);
const activeConversationId = ref(null);
const privacyDocsUrl = getPrivacyDocsUrl();
let reloadTimer = null;

function scheduleReloadFromWs(payload) {
  const cid = payload?.conversationId ?? payload;
  if (cid != null && activeConversationId.value != null
    && Number(cid) !== Number(activeConversationId.value)) {
    return;
  }
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    loadMessages({ silent: true });
  }, 150);
}

async function loadInviteForHost() {
  try {
    const data = await conferenceService.listMyInvites();
    myInvites.value = data.invites || [];
  } catch {
    myInvites.value = null;
  }
}

async function declineConference() {
  if (!conferenceInvite.value) return;
  declining.value = true;
  try {
    await declineConferenceInvite(conferenceInvite.value);
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('conferenceInvite.declineError'));
  } finally {
    declining.value = false;
  }
}

async function startConference() {
  if (!conferenceId.value) return;
  if (needsPolicyConsent.value && !policyAccepted.value) {
    ElMessage.warning(t('auth.consent.required'));
    return;
  }
  joining.value = true;
  try {
    const data = await conferenceService.joinSession(conferenceId.value, {
      policy_accepted: needsPolicyConsent.value
    });
    await router.push({
      name: 'conference-participant-live',
      params: { sessionId: String(data.session.id) }
    });
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.participant.startError'));
  } finally {
    joining.value = false;
  }
}

// Собеседник прочитал — перечитать точки без своей отметки прочтения (иначе два открытых чата будят друг друга)
function onMessagesRead(data) {
  if (String(data?.readerId) !== String(adminId.value)) return;
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    loadMessages({ silent: true, markRead: false });
  }, 150);
}

async function loadMessages({ silent = false, markRead = true } = {}) {
  if (!adminId.value) return;
  
  try {
    if (!silent) isLoadingMessages.value = true;
    const conversationsResponse = await getPrivateConversations();
    const conversation = conversationsResponse.conversations?.find(conv => 
      Number(conv.peer_user_id || conv.user_id) === Number(adminId.value)
    );
    
    if (conversation) {
      activeConversationId.value = conversation.conversation_id;
      peerName.value = conversation.peer_name
        || conversation.title
        || '';
      const messagesResponse = await getPrivateMessages(conversation.conversation_id);
      messages.value = messagesResponse?.messages || [];
      if (markRead) {
        try {
          await markPrivateMessagesAsRead(conversation.conversation_id);
        } catch (error) {
          console.error('[AdminChatView] Ошибка отметки сообщений как прочитанных:', error);
        }
      }
    } else {
      activeConversationId.value = null;
      peerName.value = '';
      messages.value = [];
    }
  } catch (error) {
    console.error('[AdminChatView] Ошибка загрузки сообщений:', error);
    if (!silent) messages.value = [];
  } finally {
    if (!silent) isLoadingMessages.value = false;
  }
}

async function handleSendMessage({ message, attachments = [] }) {
  const files = Array.isArray(attachments) ? attachments.slice(0, 1) : [];
  if ((!String(message || '').trim() && files.length === 0) || !adminId.value) return;
  
  try {
    await sendPrivateMessage({
      recipientId: parseInt(adminId.value, 10),
      content: message,
      attachments: files
    });
    chatNewMessage.value = '';
    chatAttachments.value = [];
    await loadMessages();
  } catch (error) {
    console.error('[AdminChatView] Ошибка отправки сообщения:', error);
    const code = error?.response?.data?.code;
    const apiError = error?.response?.data?.error;
    ElMessage.error(
      code === 'CHAT_CAP_DENIED'
        ? t('chat.capDenied')
        : (apiError || t('chat.sendMessageError'))
    );
  }
}

watch(adminId, async () => {
  policyAccepted.value = false;
  await loadInviteForHost();
  await loadMessages();
});

onMounted(async () => {
  if (currentUserId.value) {
    websocketService.connect(currentUserId.value);
  }
  websocketService.on('messages-updated', scheduleReloadFromWs);
  websocketService.on('conversation-updated', scheduleReloadFromWs);
  websocketService.on('messages-read', onMessagesRead);
  websocketService.on('conference-invites-updated', loadInviteForHost);
  await loadInviteForHost();
  await loadMessages();
});

onUnmounted(() => {
  if (reloadTimer) clearTimeout(reloadTimer);
  websocketService.off('messages-updated', scheduleReloadFromWs);
  websocketService.off('conversation-updated', scheduleReloadFromWs);
  websocketService.off('messages-read', onMessagesRead);
  websocketService.off('conference-invites-updated', loadInviteForHost);
});
</script>

<style scoped>
.admin-chat-header {
  position: relative;
  display: flex;
  align-items: center;
  padding: 1rem;
  padding-right: calc(var(--spacing-md) + 2rem);
  background: color-mix(in srgb, var(--color-primary) 10%, white);
  border-bottom: 2px solid var(--color-primary, #1a1a1a);
  font-size: 1.15rem;
  font-weight: bold;
}

.conference-invite {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  background: var(--color-primary-light);
  border-bottom: 1px solid var(--color-border, #dcdfe6);
}

.conference-invite-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.conference-invite-text span {
  color: var(--color-grey, #606266);
  font-size: 0.9rem;
}

.conference-invite-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.conference-invite-buttons {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.conference-invite-buttons .el-button + .el-button {
  margin-left: 0;
}

.conference-consent {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-grey, #606266);
  font-size: 0.82rem;
  line-height: 1.3;
}

.conference-consent input {
  margin: 0;
}

.conference-consent a {
  color: var(--color-primary);
  text-decoration: underline;
}

.loading-container {
  height: 200px;
  position: relative;
  padding: 2rem;
  text-align: center;
}

.chat-panel {
  height: calc(100dvh - 120px);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.chat-panel.with-invite {
  height: calc(100dvh - 190px);
}

.chat-panel :deep(.chat-container) {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}

.loading {
  color: #888;
  font-size: 1.1rem;
}

@media (max-width: 768px) {
  .admin-chat-header {
    padding: 0.75rem;
    font-size: 1rem;
  }
  
  /* Колонка на высоту экрана под шапкой сайта: заголовок и приглашение любой высоты, поле ввода не уходит вниз */
  .admin-chat-page {
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--header-height, 65px) - 16px);
    overflow: hidden;
  }

  .admin-chat-page > .admin-chat-header,
  .admin-chat-page > .conference-invite {
    flex-shrink: 0;
  }

  .chat-panel,
  .chat-panel.with-invite {
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
  }

  .conference-invite-actions {
    align-items: stretch;
    width: 100%;
  }
}
</style>
