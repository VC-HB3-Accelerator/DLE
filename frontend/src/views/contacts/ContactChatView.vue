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
  <section class="contact-chat-panel">
    <template v-if="broadcastDraftMode">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        class="broadcast-draft-alert"
      >
        <template #title>
          {{ t('contacts.broadcast.drafts.chatHint') }}
        </template>
      </el-alert>

      <div class="broadcast-draft-editor">
        <el-form class="broadcast-draft-form" label-position="top" @submit.prevent>
          <el-form-item :label="t('contacts.broadcast.subject')" required>
            <el-input
              v-model="draftSubject"
              maxlength="200"
              show-word-limit
              @input="saveDraftSoon"
              @change="saveDraftSoon"
            />
          </el-form-item>

          <el-form-item :label="t('contacts.broadcast.greeting')" required>
            <el-input
              v-model="draftGreeting"
              type="textarea"
              :rows="3"
              @input="saveDraftSoon"
              @change="saveDraftSoon"
            />
          </el-form-item>

          <el-form-item :label="t('contacts.broadcast.message')" required>
            <el-input
              v-model="draftMessage"
              type="textarea"
              :rows="8"
              @input="saveDraftSoon"
              @change="saveDraftSoon"
            />
          </el-form-item>

          <el-form-item :label="t('contacts.broadcast.signature')">
            <el-input
              v-model="draftSignature"
              type="textarea"
              :rows="4"
              @input="saveDraftSoon"
              @change="saveDraftSoon"
            />
          </el-form-item>

          <el-form-item :label="t('contacts.broadcast.legalFooter')">
            <el-input
              v-model="draftLegalFooter"
              type="textarea"
              :rows="3"
              @input="saveDraftSoon"
              @change="saveDraftSoon"
            />
          </el-form-item>

          <BroadcastEmailPreview
            :subject="draftSubject"
            :greeting="draftGreeting"
            :message="draftMessage"
            :signature="draftSignature"
            :legal-footer="draftLegalFooter"
          />

          <div class="broadcast-draft-actions">
            <el-button type="primary" :loading="draftSaving" @click="saveBroadcastDraft">
              {{ t('contacts.broadcast.drafts.save') }}
            </el-button>
            <span v-if="draftFingerprint" class="broadcast-draft-fingerprint">
              {{ t('contacts.broadcast.preview.fingerprintNote') }}
            </span>
          </div>
        </el-form>
      </div>
    </template>

    <template v-else>
      <MediaAgentStudio
        v-if="orchestratorMode && canUseOrchestrator"
        ref="studioRef"
        class="contact-orch"
        hide-composer
        :storage-namespace="String(contact?.id || route.params.id || '')"
      />

      <ChatInterface
        embedded
        :hideMessages="orchestratorMode && canUseOrchestrator"
        :center-when-empty="true"
        :welcome="isOwnCard ? cmsWelcome : null"
        :messages="messages"
        :isLoading="isLoadingMessages"
        :attachments="chatAttachments"
        :newMessage="chatNewMessage"
        :canSend="orchestratorMode && canUseOrchestrator
          ? true
          : (canSendToUsers && !!currentUserId)"
        :canAttach="true"
        :canGenerateAI="canUseOrchestrator"
        :canSelectMessages="false"
        :aiOrchestratorActive="orchestratorMode"
        :clearOnSend="true"
        :currentUserId="currentUserId"
        :treatAssistantAsSelf="isGuestContact"
        @send-message="onChatSend"
        @update:newMessage="onNewMessageUpdate"
        @update:attachments="val => chatAttachments = val"
        @toggle-ai-orchestrator="toggleOrchestratorMode"
      />
    </template>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import ChatInterface from '@/components/ChatInterface.vue';
import MediaAgentStudio from '@/components/content/MediaAgentStudio.vue';
import BroadcastEmailPreview from '@/components/contacts/BroadcastEmailPreview.vue';
import messagesService from '@/services/messagesService.js';
import listingContactService from '@/services/listingContactService.js';
import { notifyStoreCabinetAsk } from '@/services/storeService.js';
import { fetchContactAiMode, saveContactAiMode } from '@/services/mediaAgentService';
import { fetchWebWelcome } from '@/composables/useCmsWelcome';
import { useAuthContext } from '@/composables/useAuth';
import { usePermissions } from '@/composables/usePermissions';
import { useContactDetailsContext } from '@/composables/useContactDetails';
import { listingPath } from '@/constants/listingsPath';
import websocketServiceModule from '@/services/websocketService';
import { markInboxCardRead } from '@/composables/useInboxUnread';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { canSendToUsers, canUseOrchestrator: hasOrchPermission } = usePermissions();
const auth = useAuthContext();
const { userId: currentUserId, isAuthenticated } = auth;
const { contact, userId, isCreateMode } = useContactDetailsContext();
const { websocketService } = websocketServiceModule;

const isLoadingMessages = ref(true);
const messages = ref([]);
const cmsWelcome = ref(null);
const chatAttachments = ref([]);
const chatNewMessage = ref('');
const conversationId = ref(null);
const orchestratorMode = ref(false);
const studioRef = ref(null);
const draftSubject = ref('');
const draftGreeting = ref('');
const draftMessage = ref('');
const draftSignature = ref('');
const draftLegalFooter = ref('');
const draftFingerprint = ref('');
const draftDirty = ref(false);
const draftSaving = ref(false);
let draftSaveTimer = null;
let draftSaveQueued = false;

function resetDraftFields() {
  draftSubject.value = '';
  draftGreeting.value = '';
  draftMessage.value = '';
  draftSignature.value = '';
  draftLegalFooter.value = '';
  draftFingerprint.value = '';
  draftDirty.value = false;
}

function applyDraftFields(draft = {}) {
  draftSubject.value = draft.subject || '';
  draftGreeting.value = draft.greeting || draft.parts?.greeting || '';
  draftMessage.value = draft.message || draft.parts?.body || '';
  draftSignature.value = draft.signature || draft.parts?.signature || '';
  draftLegalFooter.value = draft.legal_footer || draft.parts?.legal_footer || '';
  draftFingerprint.value = draft.fingerprint || draft.parts?.fingerprint || '';
}
let chatReloadTimer = null;
let prefsLoadSeq = 0;

function scheduleChatReloadFromWs() {
  if (chatReloadTimer) clearTimeout(chatReloadTimer);
  chatReloadTimer = setTimeout(async () => {
    await loadMessages();
  }, 150);
}

let lastMarkedIncomingAt = 0;
let lastMarkedCardId = null;

function markIncomingRead() {
  if (document.visibilityState !== 'visible') return;
  if (lastMarkedCardId !== contact.value.id) {
    lastMarkedCardId = contact.value.id;
    lastMarkedIncomingAt = 0;
  }
  const me = String(currentUserId.value || '');
  const latest = messages.value.reduce((max, m) => {
    if (m.message_type !== 'public' || String(m.user_id) !== me || !m.sender_id || String(m.sender_id) === me) {
      return max;
    }
    return Math.max(max, Date.parse(m.created_at) || 0);
  }, 0);
  if (!latest || latest <= lastMarkedIncomingAt) return;
  lastMarkedIncomingAt = latest;
  markInboxCardRead(isOwnCard.value ? null : contact.value.id);
}

function onChatVisibilityChange() {
  if (document.visibilityState === 'visible') scheduleChatReloadFromWs();
}

const isGuestContact = computed(() => String(contact.value?.id || '').startsWith('guest_'));
const isOwnCard = computed(() => {
  const me = Number(currentUserId.value);
  const card = Number(contact.value?.id || route.params.id);
  return Number.isInteger(me) && me > 0 && Number.isInteger(card) && card > 0 && me === card;
});
const canUseOrchestrator = computed(
  () => hasOrchPermission.value && isOwnCard.value && !broadcastDraftMode.value && !isGuestContact.value
);
const contactIdForPrefs = computed(() => {
  const raw = contact.value?.id ?? route.params.id;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
});
const broadcastCampaignId = computed(() => {
  const raw = Number(route.query.broadcastCampaignId);
  return Number.isInteger(raw) && raw > 0 ? raw : null;
});
/** Режим правки черновика — только пока доставка ещё draft. Sent/bounce → обычный чат. */
const broadcastDraftEditable = ref(false);
const broadcastDraftMode = computed(() => (
  Boolean(broadcastCampaignId.value && contact.value?.id && broadcastDraftEditable.value)
));

async function loadOrchestratorPrefs() {
  const seq = ++prefsLoadSeq;
  const cid = contactIdForPrefs.value;
  if (!cid || !canUseOrchestrator.value || isGuestContact.value || broadcastDraftMode.value) {
    if (seq === prefsLoadSeq) orchestratorMode.value = false;
    return;
  }
  try {
    const data = await fetchContactAiMode(cid);
    if (seq !== prefsLoadSeq) return;
    orchestratorMode.value = Boolean(data?.prefs?.aiEnabled);
  } catch {
    if (seq === prefsLoadSeq) orchestratorMode.value = false;
  }
}

async function toggleOrchestratorMode() {
  if (!canUseOrchestrator.value) return;
  const cid = contactIdForPrefs.value;
  const next = !orchestratorMode.value;
  orchestratorMode.value = next;
  if (!cid) return;
  try {
    await saveContactAiMode(cid, next);
  } catch {
    orchestratorMode.value = !next;
    ElMessage.error(t('content.media.agent.aiModeSaveFailed'));
  }
}
async function saveBroadcastDraft() {
  if (!broadcastDraftMode.value) return;
  if (draftSaving.value) {
    draftSaveQueued = true;
    return;
  }
  if (!String(draftMessage.value || '').trim()) return;

  draftSaving.value = true;
  try {
    const response = await messagesService.saveBroadcastDraft(
      broadcastCampaignId.value,
      contact.value.id,
      {
        subject: draftSubject.value,
        greeting: draftGreeting.value,
        message: draftMessage.value,
        signature: draftSignature.value,
        legalFooter: draftLegalFooter.value
      }
    );
    if (response?.draft) {
      applyDraftFields(response.draft);
    }
    draftDirty.value = false;
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.broadcast.drafts.saveError'));
  } finally {
    draftSaving.value = false;
    if (draftSaveQueued) {
      draftSaveQueued = false;
      saveBroadcastDraft();
    }
  }
}
async function loadMessages() {
  if (!contact.value?.id) {
    isLoadingMessages.value = false;
    return;
  }

  isLoadingMessages.value = true;
  try {
    if (isGuestContact.value) {
      const data = await messagesService.getMessagesByUserId(contact.value.id);
      messages.value = data?.messages || [];
      conversationId.value = null;
      return;
    }

    // API /messages/public?userId=: своя → ИИ + public-стена карточки; чужая → public между парой.
    const data = await messagesService.getMessagesByUserId(contact.value.id);
    messages.value = data?.messages || [];
    const fromMsg = messages.value.find((m) => m.conversation_id)?.conversation_id;
    conversationId.value = fromMsg || null;
    markIncomingRead();
  } catch (e) {
    console.error('[ContactChatView] Ошибка загрузки сообщений:', e);
    messages.value = [];
    conversationId.value = null;
  } finally {
    isLoadingMessages.value = false;
  }
}

async function loadBroadcastDraft() {
  broadcastDraftEditable.value = false;
  resetDraftFields();
  if (!broadcastCampaignId.value || !contact.value?.id) {
    return;
  }

  try {
    const response = await messagesService.getBroadcastDraft(
      broadcastCampaignId.value,
      contact.value.id
    );
    const draft = response?.draft;
    if (draft && draft.status === 'draft' && String(draft.body || draft.message || '').trim()) {
      broadcastDraftEditable.value = true;
      applyDraftFields(draft);
      draftDirty.value = false;
      return;
    }
    // sent / bounced / error — обычный чат, без панели черновика
    return;
  } catch (e) {
    // черновика в БД ещё нет — локальное превью до prepare
  }

  try {
    const raw = sessionStorage.getItem('broadcastPreviewHistory');
    const list = raw ? JSON.parse(raw) : [];
    const match = Array.isArray(list)
      ? list.find((item) => Number(item.userId) === Number(contact.value.id)
        && (!item.campaignId || Number(item.campaignId) === Number(broadcastCampaignId.value)))
      : null;
    if (match?.body || match?.message) {
      broadcastDraftEditable.value = true;
      applyDraftFields({
        subject: match.subject,
        greeting: match.greeting,
        message: match.message || match.body,
        signature: match.signature,
        legal_footer: match.legal_footer || match.legalFooter,
        fingerprint: match.fingerprint
      });
      draftDirty.value = true;
      saveDraftSoon();
    }
  } catch (e) {
    console.error('[ContactChatView] Ошибка загрузки черновика рассылки:', e);
  }
}

function onNewMessageUpdate(val) {
  chatNewMessage.value = val;
}

function saveDraftSoon() {
  if (!broadcastDraftMode.value) return;
  draftDirty.value = true;
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
  }
  draftSaveTimer = setTimeout(() => {
    saveBroadcastDraft();
  }, 600);
}

async function onChatSend(payload) {
  if (orchestratorMode.value && canUseOrchestrator.value) {
    const text = String(payload?.message || '').trim();
    const raw = Array.isArray(payload?.attachments) ? payload.attachments : [];
    const files = raw
      .map((a) => (a?.file instanceof File ? a.file : (a instanceof File ? a : null)))
      .filter(Boolean);
    if (!text && !files.length) return;
    await studioRef.value?.send?.({ forcedText: text, forcedFiles: files });
    return;
  }
  return handleSendMessage(payload);
}

async function handleSendMessage({ message, attachments = [] }) {
  if (!contact.value?.id) return false;

  if (broadcastDraftMode.value) {
    await saveBroadcastDraft();
    ElMessage.success(t('contacts.broadcast.drafts.savedInChat'));
    return true;
  }

  if (contact.value.is_blocked) {
    ElMessageBox.alert(t('contacts.details.userBlocked'), t('common.error'), { type: 'error' });
    return false;
  }

  const listingAskFlow = Boolean(String(route.query.listingAsk || '').trim());
  const hasAnyId = contact.value.email || contact.value.telegram || contact.value.wallet;
  // listingAsk / stub гостя / собеседник (peer_only — контакты скрыты): web-public без email/tg/wallet у карточки
  if (
    !isGuestContact.value
    && !hasAnyId
    && !listingAskFlow
    && !contact.value._listingAskStub
    && !contact.value.peer_only
  ) {
    ElMessageBox.alert(t('contacts.details.noIdentifiers'), t('common.error'), { type: 'warning' });
    return false;
  }

  const files = Array.isArray(attachments) ? attachments.slice(0, 1) : [];
  if (!String(message || '').trim() && files.length === 0) return false;

  const sessionUserId = Number(currentUserId.value);
  const contactNum = Number(contact.value.id);
  const ownCard = Number.isInteger(sessionUserId) && sessionUserId > 0 && sessionUserId === contactNum;

  try {
    const result = isGuestContact.value
      ? await messagesService.sendToGuestContact({
        toUserId: contact.value.id,
        message,
        attachments: files
      })
      : await messagesService.sendMessage({
        // Не передаём conversationId — иначе user_chat может попасть в public_chat и наоборот
        message,
        attachments: files,
        toUserId: ownCard ? undefined : contact.value.id
      });

    if (result?.success) {
      chatNewMessage.value = '';
      await loadMessages();
      return true;
    }
    throw new Error(result?.message || t('common.unknownError'));
  } catch (e) {
    const code = e?.response?.data?.code;
    ElMessageBox.alert(
      code === 'CHAT_CAP_DENIED'
        ? t('chat.capDenied')
        : t('contacts.details.sendError', { error: e?.response?.data?.error || e?.message || e }),
      t('common.error'),
      { type: 'error' }
    );
    return false;
  }
}

async function loadCmsWelcome() {
  if (!isOwnCard.value) {
    cmsWelcome.value = null;
    return;
  }
  try {
    const { welcome } = await fetchWebWelcome();
    cmsWelcome.value = welcome;
  } catch (_) {
    cmsWelcome.value = null;
  }
}

async function bootstrap() {
  if (isCreateMode.value) {
    router.replace({ name: 'contact-profile', params: { id: 'new' } });
    return;
  }
  await Promise.all([loadMessages(), loadOrchestratorPrefs(), loadCmsWelcome()]);
  await loadBroadcastDraft();
  await maybeSendListingAsk();
  await maybeSendStoreAsk();
}

let storeAskSent = false;
let listingAskSent = false;

async function clearListingAskQuery() {
  if (!route.query.listingAsk && !route.query.listingSlug && !route.query.listingAskDone) return;
  const q = { ...route.query };
  delete q.listingAsk;
  delete q.listingSlug;
  delete q.listingAskDone;
  await router.replace({
    name: 'contact-details',
    params: { id: route.params.id },
    query: q,
  });
}

/**
 * Автосообщение «Консультация: url» по объявлению.
 * Если listingAskDone=1 — уже отправили с карточки, только чистим query.
 */
async function maybeSendListingAsk() {
  if (broadcastDraftMode.value || isCreateMode.value) return;
  const pageIdRaw = String(route.query.listingAsk || '').trim();
  if (!pageIdRaw || listingAskSent) return;
  listingAskSent = true;

  if (String(route.query.listingAskDone || '') === '1') {
    const slug = String(route.query.listingSlug || '').trim();
    const prefix = t('blog.listingContact.consultPrefix');
    if (slug && contact.value?._listingAskStub) {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      messages.value = [{
        id: `listing-ask-${pageIdRaw}`,
        content: `${prefix} ${origin}${listingPath(slug)}`,
        role: 'user',
        sender_type: 'user',
        message_type: 'public',
        created_at: new Date().toISOString(),
      }];
    } else {
      await loadMessages();
    }
    await clearListingAskQuery();
    return;
  }

  const pageId = Number(pageIdRaw);
  if (!Number.isInteger(pageId) || pageId <= 0) {
    listingAskSent = false;
    return;
  }

  try {
    await listingContactService.consult({
      pageId,
      messagePrefix: t('blog.listingContact.consultPrefix'),
      isAuthenticated: Boolean(isAuthenticated?.value),
    });
    await clearListingAskQuery();
    await loadMessages();
  } catch (e) {
    listingAskSent = false;
    ElMessageBox.alert(
      e?.response?.data?.error || e?.message || t('blog.listingContact.sendError'),
      t('common.error'),
      { type: 'error' }
    );
  }
}

async function maybeSendStoreAsk() {
  if (broadcastDraftMode.value || isCreateMode.value) return;
  const raw = String(route.query.storeAsk || '').trim();
  if (!raw || storeAskSent) return;
  const ids = [...new Set(raw.split(',').map((x) => x.trim()).filter(Boolean))];
  if (!ids.length) return;
  storeAskSent = true;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const links = ids.map((id) => `${origin}/store/${id}`).join('\n');
  const message = t('store.cabinet.askMessage', { links });
  const ok = await handleSendMessage({ message, attachments: [] });
  if (!ok) {
    storeAskSent = false;
    return;
  }
  try {
    await notifyStoreCabinetAsk(ids, route.params.id);
  } catch {
    /* событие CRM не должно откатывать уже отправленное сообщение */
  }
  const q = { ...route.query };
  delete q.storeAsk;
  await router.replace({
    name: 'contact-details',
    params: { id: route.params.id },
    query: q,
  });
}

onMounted(() => {
  if (currentUserId.value) {
    // Не держать guest-auth на сокете редактора (после гостевого чата в той же вкладке)
    websocketService.connect(currentUserId.value, { guestId: null });
  }
  websocketService.on('messages-updated', scheduleChatReloadFromWs);
  websocketService.on('conversation-updated', scheduleChatReloadFromWs);
  // События, пришедшие пока сокет переподключался или вкладка спала, теряются — догоняем перезагрузкой
  websocketService.on('connected', scheduleChatReloadFromWs);
  websocketService.on('messages-read', scheduleChatReloadFromWs);
  document.addEventListener('visibilitychange', onChatVisibilityChange);
  bootstrap();
});

onBeforeUnmount(async () => {
  if (chatReloadTimer) clearTimeout(chatReloadTimer);
  websocketService.off('messages-updated', scheduleChatReloadFromWs);
  websocketService.off('conversation-updated', scheduleChatReloadFromWs);
  websocketService.off('connected', scheduleChatReloadFromWs);
  websocketService.off('messages-read', scheduleChatReloadFromWs);
  document.removeEventListener('visibilitychange', onChatVisibilityChange);
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
  if (broadcastDraftMode.value && draftDirty.value) {
    await saveBroadcastDraft();
  }
});

watch(isOwnCard, () => {
  loadCmsWelcome();
});

watch(userId, async () => {
  messages.value = [];
  conversationId.value = null;
  chatNewMessage.value = '';
  chatAttachments.value = [];
  resetDraftFields();
  storeAskSent = false;
  listingAskSent = false;
  await loadMessages();
  await loadBroadcastDraft();
  await maybeSendListingAsk();
  await maybeSendStoreAsk();
});

watch(() => contact.value?.id, async (newId, oldId) => {
  if (newId && newId !== oldId) {
    storeAskSent = false;
    listingAskSent = false;
    await Promise.all([loadMessages(), loadOrchestratorPrefs()]);
    await loadBroadcastDraft();
    await maybeSendListingAsk();
    await maybeSendStoreAsk();
  }
});

watch(broadcastCampaignId, async () => {
  await loadBroadcastDraft();
});

watch(() => route.query.storeAsk, async () => {
  await maybeSendStoreAsk();
});

watch(() => route.query.listingAsk, async () => {
  await maybeSendListingAsk();
});
</script>

<style scoped>
.contact-chat-panel {
  border: none;
  border-radius: var(--block-radius);
  background: var(--color-white);
  box-shadow: none;
  overflow: hidden;
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  max-height: none;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.broadcast-draft-alert {
  margin: 12px auto 0;
  width: 100%;
  max-width: 720px;
  box-sizing: border-box;
}

.broadcast-draft-editor {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 12px;
  display: flex;
  justify-content: center;
}

.broadcast-draft-form {
  width: 100%;
  max-width: 720px;
}

.broadcast-draft-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  margin-bottom: 24px;
}

.broadcast-draft-fingerprint {
  font-size: var(--font-size-sm);
  color: var(--color-text-light);
}

.contact-chat-panel :deep(.chat-container) {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}

.contact-chat-panel :deep(.chat-container--composer-only) {
  flex: 0 0 auto;
  height: auto !important;
  min-height: 0;
  max-height: none;
  position: relative;
  z-index: 2;
  overflow: visible;
}

.contact-orch {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  position: relative;
  z-index: 1;
}

.contact-chat-panel :deep(.contact-orch.work) {
  min-height: 0;
  height: 100%;
  border-radius: 0;
}

@media (max-width: 768px) {
  .contact-chat-panel {
    flex: 1 1 auto;
    min-height: 0;
    height: auto;
    max-height: none;
    border-radius: 0;
    overflow: hidden;
  }
}

/* TZ package C safe */
@media (max-width: 768px) {
  .page, .layout, .panel, .settings-panel, [class*="container"], [class*="layout"], [class*="panel"] {
    max-width: 100%;
    box-sizing: border-box;
  }
}
</style>
