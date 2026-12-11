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
  <div
    class="chat-container"
    :class="{
      'chat-container--embedded': embedded,
      'chat-container--composer-only': hideMessages,
      'chat-container--landing': showLanding,
    }"
  >
    <div
      v-if="(showLanding || welcomeAboveComposer) && hasWelcomeBody"
      class="chat-landing"
      :class="{ 'chat-landing--above': welcomeAboveComposer }"
    >
      <div class="chat-landing__welcome">
        <h1 v-if="welcomeTitle" class="chat-landing__title">{{ welcomeTitle }}</h1>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div v-if="welcomeContentHtml" class="chat-landing__content" v-html="welcomeContentHtml" />
        <div v-if="welcomeButtonBranches.length" class="chat-landing__buttons">
          <component
            :is="branchHref(branch) ? 'a' : 'button'"
            v-for="branch in welcomeButtonBranches"
            :key="'btn-' + branch.id"
            v-bind="branchAttrs(branch)"
            class="chat-landing__branch"
            @click="onWelcomeBranch(branch, $event)"
          >
            {{ branch.label }}
          </component>
        </div>
        <div v-if="welcomeTextBranches.length" class="chat-landing__texts">
          <component
            :is="branchHref(branch) ? 'a' : 'button'"
            v-for="branch in welcomeTextBranches"
            :key="'txt-' + branch.id"
            v-bind="branchAttrs(branch)"
            class="chat-landing__text"
            @click="onWelcomeBranch(branch, $event)"
          >
            {{ branch.label }}
          </component>
        </div>
      </div>
    </div>

    <!-- Блок истории сообщений -->
    <div
      v-show="!hideMessages && !showLanding && !(welcomeAboveComposer && hasWelcomeBody)"
      ref="messagesContainer"
      class="chat-messages"
      :style="panelWidthStyle(messagesWidth)"
      @scroll="handleScroll"
    >
      <div class="chat-messages-inner">
      <div v-for="message in threadMessages" :key="message.id" :class="['message-wrapper', { 'selected-message': selectedMessageIds.includes(message.id), 'message-wrapper--selectable': props.canSelectMessages }]">
        <label
          v-if="props.canSelectMessages"
          class="admin-select-label"
          @click.stop
        >
          <input
            type="checkbox"
            class="admin-select-checkbox"
            :checked="selectedMessageIds.includes(message.id)"
            :aria-label="'select-message-' + message.id"
            @change="() => toggleSelectMessage(message.id)"
          />
        </label>
        <div class="message-wrapper__body">
          <Message 
            :message="message" 
            :isPrivateChat="isPrivateChat"
            :currentUserId="currentUserId"
            :treatAssistantAsSelf="treatAssistantAsSelf"
            @consent-granted="handleConsentGranted"
            @cms-branch="handleCmsBranch"
            @hide-for-me="handleHideForMe"
          />
        </div>
      </div>
      </div>
    </div>

    <!-- Блок ввода сообщений -->
    <div
      ref="chatInputRef"
      class="chat-input"
      :style="panelWidthStyle(inputWidth)"
    >
      <div class="attachment-preview" v-if="localAttachments.length > 0">
        <div
          v-for="(file, index) in localAttachments"
          :key="index"
          class="preview-item"
          :class="{
            'preview-item--video-note': file.kind === 'video_note',
            'preview-item--voice': file.kind === 'audio' || (file.type && file.type.startsWith('audio/')),
          }"
        >
          <img v-if="file.type.startsWith('image/')" :src="file.previewUrl" class="image-preview"/>
          <VoiceMessageBubble
            v-else-if="(file.kind === 'audio' || (file.type && file.type.startsWith('audio/'))) && file.previewUrl"
            :src="file.previewUrl"
            :play-label="t('chat.playVoice')"
          />
          <VideoNoteBubble
            v-else-if="file.kind === 'video_note' && file.previewUrl"
            :src="file.previewUrl"
            :size="64"
            :play-label="t('chat.playVideoNote')"
          />
          <video v-else-if="file.type.startsWith('video/') && file.previewUrl" :src="file.previewUrl" class="video-preview" muted playsinline />
          <div v-else class="file-preview">
            <span>&#128196; {{ file.name }} ({{ formatFileSize(file.size) }})</span>
          </div>
          <button @click="removeAttachment(index)" class="remove-attachment-btn">×</button>
        </div>
      </div>

      <div v-if="isAudioRecording || isVideoRecording" class="record-status">
        <div v-if="isVideoRecording" class="video-note-live" aria-hidden="true">
          <video
            ref="videoPreviewRef"
            class="video-note-live__media"
            autoplay
            muted
            playsinline
            webkit-playsinline
          />
          <span class="video-note-live__ring" />
        </div>
        <div v-else-if="isAudioRecording" class="voice-live" aria-hidden="true">
          <span
            v-for="(h, i) in audioLiveBars"
            :key="i"
            class="voice-live__bar"
            :style="{ height: `${h}%` }"
          />
        </div>
        <div class="record-status__text">
          <span>{{ isVideoRecording ? t('chat.recordingVideo') : t('chat.recordingAudio') }}</span>
          <button type="button" class="record-cancel-btn" @click="cancelRecording">{{ t('chat.cancelRecord') }}</button>
        </div>
      </div>

      <div class="chat-compose-row">
        <div class="input-shell" :class="{ 'input-shell--multiline': isMultilineInput }">
          <button
            v-if="props.canGenerateAI"
            type="button"
            class="ai-inline-btn"
            :class="{ 'is-active': props.aiOrchestratorActive }"
            :title="t('chat.aiOrchestratorToggle')"
            @click="toggleAiOrchestrator"
          >
            <span class="ai-inline-btn__label">AI</span>
          </button>
          <button
            v-if="showPlusButton && isComposerMobile"
            ref="plusButtonRef"
            type="button"
            class="plus-button slot-icon-btn"
            :title="t('chat.composerPlus')"
            :disabled="!props.canSend || isAudioRecording || isVideoRecording"
            :aria-expanded="plusOpen"
            @click.stop="togglePlus"
          >
            <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
          </button>
          <textarea
            ref="messageInputRef"
            :value="newMessage"
            @input="handleInput"
            :placeholder="t('chat.inputPlaceholder')"
            :disabled="isLoading || !props.canSend || isAudioRecording || isVideoRecording"
            autofocus
            rows="1"
            @keydown.enter="onEnterKey"
            @focus="handleFocus"
            @blur="handleBlur"
          />
          <div ref="slotClusterRef" class="slot-cluster">
            <Teleport to="body">
              <div
                v-if="plusOpen"
                ref="plusWidgetRef"
                class="plus-widget"
                :style="plusWidgetStyle"
                role="menu"
              >
              <template v-for="mode in plusMenuModes" :key="mode">
                <label
                  v-if="mode === 'file'"
                  class="plus-widget__btn slot-icon-btn"
                  for="chat-attach-input"
                  role="menuitem"
                  :title="slotTitle('file')"
                >
                  <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m21.44 11.05-9.19 9.19a6 6 0 1 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 1 1-2.83-2.83l8.49-8.48" />
                  </svg>
                </label>
                <button
                  v-else
                  type="button"
                  class="plus-widget__btn slot-icon-btn"
                  :class="{ 'plus-widget__btn--active': mode === slotMode }"
                  :title="slotTitle(mode)"
                  role="menuitem"
                  :disabled="mode === 'send' ? false : extraSlotDisabled(mode)"
                  @click.stop="selectSlotMode(mode)"
                >
                  <svg v-if="mode === 'audio'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                    <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
                  </svg>
                  <svg v-else-if="mode === 'video_note'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="2.5" y="6.5" width="13" height="11" rx="2" />
                    <path d="m15.5 10 5.2-2.7c.5-.3 1.1.1 1.1.7v8c0 .6-.6 1-1.1.7L15.5 14" />
                  </svg>
                  <svg v-else-if="mode === 'phone'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.68 2.35a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.75.32 1.54.55 2.35.68A2 2 0 0 1 22 16.92z" />
                  </svg>
                  <svg v-else class="chat-icon send-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M22 2 11 13" />
                    <path d="M22 2 15 22 11 13 2 9 22 2z" />
                  </svg>
                </button>
              </template>
              </div>
            </Teleport>
            <div v-if="!isComposerMobile" class="slot-inline">
              <template v-for="mode in composerExtraSlotModes" :key="`inline-${mode}`">
                <label
                  v-if="mode === 'file'"
                  class="slot-icon-btn"
                  for="chat-attach-input"
                  :title="slotTitle('file')"
                >
                  <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m21.44 11.05-9.19 9.19a6 6 0 1 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 1 1-2.83-2.83l8.49-8.48" />
                  </svg>
                </label>
                <button
                  v-else
                  type="button"
                  class="slot-icon-btn"
                  :class="{
                    recording: (mode === 'audio' && isAudioRecording) || (mode === 'video_note' && isVideoRecording),
                    'recording--video': mode === 'video_note' && isVideoRecording,
                  }"
                  :title="slotTitle(mode)"
                  :disabled="extraSlotDisabled(mode)"
                  @mousedown="onSlotPointerDown(mode, $event)"
                  @touchstart="onSlotPointerDown(mode, $event)"
                  @contextmenu.prevent
                >
                  <svg v-if="mode === 'audio'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                    <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
                  </svg>
                  <svg v-else-if="mode === 'video_note'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="2.5" y="6.5" width="13" height="11" rx="2" />
                    <path d="m15.5 10 5.2-2.7c.5-.3 1.1.1 1.1.7v8c0 .6-.6 1-1.1.7L15.5 14" />
                  </svg>
                  <svg v-else-if="mode === 'phone'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.68 2.35a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.75.32 1.54.55 2.35.68A2 2 0 0 1 22 16.92z" />
                  </svg>
                </button>
              </template>
            </div>
            <input
              id="chat-attach-input"
              ref="attachInputRef"
              class="chat-attach-input"
              type="file"
              tabindex="-1"
              :aria-label="slotTitle('file')"
              accept=".txt,.pdf,.jpg,.jpeg,.png,.gif,.webp,.mp3,.wav,.ogg,.webm,.m4a,.mp4,.avi,.mov,.docx,.xlsx,.pptx,.odt,.ods,.odp,.zip,.rar,.7z,audio/*,video/*,image/*"
              @change="onAttachInputChange"
            />
          </div>
        </div>
        <button
          v-if="showExternalPhoneButton"
          type="button"
          class="external-phone-btn slot-icon-btn"
          :title="slotTitle('phone')"
          :disabled="extraSlotDisabled('phone')"
          @mousedown="onSlotPointerDown('phone', $event)"
          @touchstart="onSlotPointerDown('phone', $event)"
          @contextmenu.prevent
        >
          <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.68 2.35a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.75.32 1.54.55 2.35.68A2 2 0 0 1 22 16.92z" />
          </svg>
        </button>
        <label
          v-if="activeSlotMode === 'file'"
          class="send-button slot-icon-btn send-button--mode"
          for="chat-attach-input"
          :title="slotTitle('file')"
        >
          <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m21.44 11.05-9.19 9.19a6 6 0 1 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 1 1-2.83-2.83l8.49-8.48" />
          </svg>
        </label>
        <button
          v-else
          type="button"
          class="send-button slot-icon-btn"
          :class="{
            'send-button--mode': activeSlotMode !== 'send',
            recording: isComposerMobile && (isAudioRecording || isVideoRecording),
            'recording--video': isComposerMobile && isVideoRecording,
          }"
          :title="slotTitle(activeSlotMode)"
          :disabled="isSlotActionDisabled(activeSlotMode)"
          @mousedown="onSlotPointerDown(activeSlotMode, $event)"
          @touchstart="onSlotPointerDown(activeSlotMode, $event)"
          @contextmenu.prevent
        >
          <svg v-if="activeSlotMode === 'audio'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
            <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
          </svg>
          <svg v-else-if="activeSlotMode === 'video_note'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2.5" y="6.5" width="13" height="11" rx="2" />
            <path d="m15.5 10 5.2-2.7c.5-.3 1.1.1 1.1.7v8c0 .6-.6 1-1.1.7L15.5 14" />
          </svg>
          <svg v-else-if="activeSlotMode === 'phone'" class="chat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.68 2.35a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.75.32 1.54.55 2.35.68A2 2 0 0 1 22 16.92z" />
          </svg>
          <svg v-else class="chat-icon send-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M22 2 11 13" />
            <path d="M22 2 15 22 11 13 2 9 22 2z" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import Message from './Message.vue';
import VoiceMessageBubble from './chat/VoiceMessageBubble.vue';
import VideoNoteBubble from './chat/VideoNoteBubble.vue';
import eventBus from '@/utils/eventBus';
import api from '@/api/axios';
import { useAuthContext } from '@/composables/useAuth';
import { cloneDefaultCaps } from '@/shared/chatRoleCaps.js';
import {
  MEDIA_MAX_BYTES,
  VIDEO_NOTE_MAX_SECONDS,
  AUDIO_MAX_SECONDS,
  ATTACHMENT_KINDS,
  detectAttachmentKind,
  isMediaTooLarge
} from '@/shared/mediaLimits.js';

const { t, locale: i18nLocale } = useI18n();
const router = useRouter();
const { isAuthenticated, userAccessLevel } = useAuthContext();
const chatCaps = ref(cloneDefaultCaps());

const props = defineProps({
  messages: {
    type: Array,
    default: () => [],
  },
  isLoading: Boolean,
  newMessage: String, // Для v-model
  attachments: Array, // Для v-model
  // Добавляем пропс для проверки, есть ли еще сообщения для загрузки
  hasMoreMessages: Boolean,
  
  // Новые props для точного контроля прав
  canSend: { type: Boolean, default: true },           // Может отправлять сообщения
  canGenerateAI: { type: Boolean, default: false },    // Кнопка AI (оркестратор)
  canSelectMessages: { type: Boolean, default: false }, // Может выбирать сообщения
  canAttach: { type: Boolean, default: true },         // Может прикреплять файлы
  aiOrchestratorActive: { type: Boolean, default: false },
  
  // Props для приватного чата
  isPrivateChat: { type: Boolean, default: false },    // Это приватный чат
  currentUserId: { type: [String, Number], default: null }, // ID текущего пользователя
  /** CRM гость: исходящие ИИ/редактора справа */
  treatAssistantAsSelf: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false }, // Встроенный режим: лента сверху, ввод снизу
  clearOnSend: { type: Boolean, default: true }, // очищать поле после emit send-message
  hideMessages: { type: Boolean, default: false }, // только композер (режим оркестратора)
  centerWhenEmpty: { type: Boolean, default: true },
  welcome: { type: Object, default: null },
});

const emit = defineEmits([
  'update:newMessage',
  'update:attachments',
  'send-message',
  'load-more', // Событие для загрузки старых сообщений
  'toggle-ai-orchestrator',
  'remove-consent-messages', // Событие для удаления системных сообщений о согласиях
]);

const hiddenMessageIds = ref(new Set());

const threadMessages = computed(() => (
  (props.messages || []).filter((message) => {
    if (message?.cmsEphemeral) return false;
    if (message?.id != null && hiddenMessageIds.value.has(message.id)) return false;
    return true;
  })
));

function handleHideForMe(messageId) {
  if (messageId == null || messageId === '') return;
  const next = new Set(hiddenMessageIds.value);
  next.add(messageId);
  hiddenMessageIds.value = next;
}

// Начали печатать в пустом чате — поле вниз (как в мессенджере), не возвращаем в центр до смены приветствия
const composerDropped = ref(false);

const showLanding = computed(() => (
  props.centerWhenEmpty
  && !props.hideMessages
  && !props.isLoading
  && threadMessages.value.length === 0
  && !composerDropped.value
));

const welcomeAboveComposer = computed(() => (
  composerDropped.value
  && !props.hideMessages
  && threadMessages.value.length === 0
));

function welcomeLocaleBlock() {
  const map = props.welcome?.i18n;
  if (!map || typeof map !== 'object') return { locale: 'ru', block: null };
  const loc = String(i18nLocale.value || 'ru').toLowerCase().startsWith('en') ? 'en' : 'ru';
  if (map[loc]) return { locale: loc, block: map[loc] };
  if (map.ru) return { locale: 'ru', block: map.ru };
  if (map.en) return { locale: 'en', block: map.en };
  const first = Object.keys(map)[0];
  return first ? { locale: first, block: map[first] } : { locale: loc, block: null };
}

const welcomeTitle = computed(() => String(welcomeLocaleBlock().block?.title || '').trim());
const welcomeContent = computed(() => String(welcomeLocaleBlock().block?.content || '').trim());
const welcomeContentHtml = computed(() => {
  if (!welcomeContent.value || welcomeContent.value === welcomeTitle.value) return '';
  return DOMPurify.sanitize(marked.parse(welcomeContent.value));
});
const welcomeBranches = computed(() => {
  const branches = welcomeLocaleBlock().block?.branches;
  return Array.isArray(branches) ? branches : [];
});
const welcomeButtonBranches = computed(() => welcomeBranches.value.filter((branch) => branch.ui !== 'text'));
const welcomeTextBranches = computed(() => welcomeBranches.value.filter((branch) => branch.ui === 'text'));
const hasWelcomeBody = computed(() => (
  Boolean(props.welcome)
  && (welcomeTitle.value || welcomeContent.value || welcomeBranches.value.length)
));

function branchHref(branch) {
  return branch?.action === 'open_link' ? String(branch.url || '').trim() : '';
}

function branchAttrs(branch) {
  const href = branchHref(branch);
  if (!href) return { type: 'button' };
  return branch.new_tab ? { href, target: '_blank', rel: 'noopener' } : { href };
}

function sameSitePath(href) {
  try {
    const url = new URL(href, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : '';
  } catch (_) {
    return '';
  }
}

function onWelcomeBranch(branch, event) {
  const href = branchHref(branch);
  if (href) {
    if (branch.new_tab || event?.ctrlKey || event?.metaKey || event?.shiftKey || event?.button > 0) return;
    const path = sameSitePath(href);
    if (!path) return;
    event?.preventDefault();
    router.push(path);
    return;
  }
  handleCmsBranch({ payload: branch.payload || branch.label || '', branch });
}

const messagesContainer = ref(null);
const messageInputRef = ref(null);
const chatInputRef = ref(null);
const slotClusterRef = ref(null);
const plusButtonRef = ref(null);
const plusWidgetRef = ref(null);
const attachInputRef = ref(null);
const plusWidgetStyle = ref({});
const SLOT_MODES = ['send', 'file', 'audio', 'video_note', 'phone'];
const slotMode = ref('send');
const plusOpen = ref(false);
const isComposerMobile = ref(typeof window !== 'undefined' && window.innerWidth <= 768);
const HOLD_MS = 220;
const RECORD_MIN_MS = 800;
let slotHoldTimer = null;
let slotHoldActive = false;
let pointerAction = 'send';
let pendingAutoSend = false;
let recordingStartPending = false;
let recordStartedAt = 0;

function panelWidthStyle() {
  return undefined;
}

function handleConsentGranted(messageId) {
  // После подписания удаляем системное сообщение о необходимости согласия
  emit('remove-consent-messages', [messageId]);
}

function handleCmsBranch({ payload, branch }) {
  if (!payload) return;
  const ragHint = String(branch?.rag_hint || branch?.ragHint || '').trim().toLowerCase();
  emit('send-message', {
    message: payload,
    attachments: [],
    ...(ragHint ? { rag_hint: ragHint } : {})
  });
}

// Локальное состояние для предпросмотра, синхронизированное с props.attachments
const localAttachments = ref([...props.attachments]);
watch(() => props.attachments, (newVal) => {
  // Обновляем локальное состояние, только если внешнее изменилось
  if (JSON.stringify(newVal) !== JSON.stringify(localAttachments.value)) {
      // Очищаем старые URL превью перед обновлением
      localAttachments.value.forEach(att => {
        if (att.previewUrl) {
          URL.revokeObjectURL(att.previewUrl);
        }
      });
      localAttachments.value = [...newVal];
  }
}, { deep: true });

// --- Логика записи медиа (остается здесь, так как связана с UI компонента) ---
const isAudioRecording = ref(false);
const isVideoRecording = ref(false);
const audioRecorder = ref(null);
const videoRecorder = ref(null);
const audioStream = ref(null);
const videoStream = ref(null);
const videoPreviewRef = ref(null);
const recordedAudioChunks = ref([]);
const recordedVideoChunks = ref([]);
const AUDIO_LIVE_BAR_COUNT = 24;
const audioLiveBars = ref(Array(AUDIO_LIVE_BAR_COUNT).fill(18));
let discardAudioOnStop = false;
let discardVideoOnStop = false;
let recordLimitTimer = null;
let audioMeterCtx = null;
let audioAnalyser = null;
let audioMeterRaf = 0;
let audioMeterData = null;

function clearRecordLimitTimer() {
  if (recordLimitTimer) {
    clearTimeout(recordLimitTimer);
    recordLimitTimer = null;
  }
}

function stopAudioMeter() {
  if (audioMeterRaf) {
    cancelAnimationFrame(audioMeterRaf);
    audioMeterRaf = 0;
  }
  audioAnalyser = null;
  audioMeterData = null;
  if (audioMeterCtx) {
    try { audioMeterCtx.close(); } catch (_) { /* ignore */ }
    audioMeterCtx = null;
  }
  audioLiveBars.value = Array(AUDIO_LIVE_BAR_COUNT).fill(18);
}

function startAudioMeter(stream) {
  stopAudioMeter();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !stream) return;
  try {
    audioMeterCtx = new AC();
    const source = audioMeterCtx.createMediaStreamSource(stream);
    audioAnalyser = audioMeterCtx.createAnalyser();
    audioAnalyser.fftSize = 64;
    audioAnalyser.smoothingTimeConstant = 0.72;
    // только анализ, без вывода в динамики (иначе feedback)
    source.connect(audioAnalyser);
    audioMeterData = new Uint8Array(audioAnalyser.frequencyBinCount);
    if (audioMeterCtx.state === 'suspended') {
      audioMeterCtx.resume().catch(() => {});
    }

    const tick = () => {
      if (!audioAnalyser || !audioMeterData) return;
      audioAnalyser.getByteFrequencyData(audioMeterData);
      const n = AUDIO_LIVE_BAR_COUNT;
      const step = Math.max(1, Math.floor(audioMeterData.length / n));
      const out = [];
      for (let i = 0; i < n; i += 1) {
        let sum = 0;
        for (let j = 0; j < step; j += 1) sum += audioMeterData[i * step + j] || 0;
        const avg = sum / step;
        out.push(14 + Math.round((avg / 255) * 86));
      }
      audioLiveBars.value = out;
      audioMeterRaf = requestAnimationFrame(tick);
    };
    audioMeterRaf = requestAnimationFrame(tick);
  } catch (_) {
    stopAudioMeter();
  }
}

function detachVideoPreview() {
  const el = videoPreviewRef.value;
  if (!el) return;
  try { el.pause(); } catch (_) { /* ignore */ }
  el.srcObject = null;
}

async function attachVideoPreview(stream) {
  await nextTick();
  const el = videoPreviewRef.value;
  if (!el || !stream) return;
  el.srcObject = stream;
  el.muted = true;
  try {
    await el.play();
  } catch (_) {
    /* muted + playsinline обычно хватает для autoplay */
  }
}

function stopMediaStream(streamRef, kind) {
  if (kind === 'video') detachVideoPreview();
  if (kind === 'audio') stopAudioMeter();
  if (streamRef.value) {
    streamRef.value.getTracks().forEach((track) => track.stop());
    streamRef.value = null;
  }
}

function showMediaError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    ElMessage.error(t('chat.mediaPermissionDenied'));
    return;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    ElMessage.error(t('chat.mediaDeviceMissing'));
    return;
  }
  ElMessage.error(t('chat.mediaRecordError'));
}

const startAudioRecording = async () => {
  try {
    if (isAudioRecording.value) return;
    discardAudioOnStop = false;
    recordingStartPending = true;
    audioStream.value = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!recordingStartPending) {
      stopMediaStream(audioStream, 'audio');
      return;
    }
    recordedAudioChunks.value = [];
    audioRecorder.value = new MediaRecorder(audioStream.value);
    audioRecorder.value.ondataavailable = (event) => {
      if (event.data.size > 0) recordedAudioChunks.value.push(event.data);
    };
    audioRecorder.value.onstop = () => {
      stopMediaStream(audioStream, 'audio');
      isAudioRecording.value = false;
      clearRecordLimitTimer();
      if (discardAudioOnStop) {
        recordedAudioChunks.value = [];
        discardAudioOnStop = false;
        return;
      }
      if (Date.now() - recordStartedAt < RECORD_MIN_MS) {
        recordedAudioChunks.value = [];
        return;
      }
      if (recordedAudioChunks.value.length === 0) return;
      const audioBlob = new Blob(recordedAudioChunks.value, { type: 'audio/webm' });
      const audioFile = new File([audioBlob], `audio-${Date.now()}.webm`, { type: 'audio/webm' });
      addAttachment(audioFile, ATTACHMENT_KINDS.AUDIO);
      recordedAudioChunks.value = [];
      maybeAutoSendRecord();
    };
    audioRecorder.value.start();
    isAudioRecording.value = true;
    recordingStartPending = false;
    recordStartedAt = Date.now();
    startAudioMeter(audioStream.value);
    clearRecordLimitTimer();
    recordLimitTimer = setTimeout(() => {
      stopAudioRecording({ discard: false });
    }, AUDIO_MAX_SECONDS * 1000);
  } catch (error) {
    recordingStartPending = false;
    pendingAutoSend = false;
    showMediaError(error);
  }
};

const stopAudioRecording = async ({ discard = false } = {}) => {
  if (discard) discardAudioOnStop = true;
  if (!isAudioRecording.value || !audioRecorder.value || audioRecorder.value.state === 'inactive') {
    stopMediaStream(audioStream, 'audio');
    isAudioRecording.value = false;
    return;
  }
  try {
    audioRecorder.value.stop();
  } catch (_) {
    isAudioRecording.value = false;
    stopMediaStream(audioStream, 'audio');
  }
};

const startVideoRecording = async () => {
  try {
    if (isVideoRecording.value) return;
    discardVideoOnStop = false;
    recordingStartPending = true;
    videoStream.value = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user' },
      audio: true
    });
    if (!recordingStartPending) {
      stopMediaStream(videoStream, 'video');
      return;
    }
    recordedVideoChunks.value = [];
    let options = { mimeType: 'video/webm;codecs=vp9,opus' };
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
      if (!MediaRecorder.isTypeSupported(options.mimeType)) {
        options = { mimeType: 'video/webm' };
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
          options = {};
        }
      }
    }
    videoRecorder.value = new MediaRecorder(videoStream.value, options);
    videoRecorder.value.ondataavailable = (event) => {
      if (event.data.size > 0) recordedVideoChunks.value.push(event.data);
    };
    videoRecorder.value.onstop = () => {
      stopMediaStream(videoStream, 'video');
      isVideoRecording.value = false;
      clearRecordLimitTimer();
      if (discardVideoOnStop) {
        recordedVideoChunks.value = [];
        discardVideoOnStop = false;
        return;
      }
      if (Date.now() - recordStartedAt < RECORD_MIN_MS) {
        recordedVideoChunks.value = [];
        return;
      }
      if (recordedVideoChunks.value.length === 0) return;
      const mime = videoRecorder.value.mimeType || 'video/webm';
      const videoBlob = new Blob(recordedVideoChunks.value, { type: mime });
      const videoFile = new File([videoBlob], `video-note-${Date.now()}.webm`, { type: mime });
      addAttachment(videoFile, ATTACHMENT_KINDS.VIDEO_NOTE);
      recordedVideoChunks.value = [];
      maybeAutoSendRecord();
    };
    videoRecorder.value.start();
    isVideoRecording.value = true;
    recordingStartPending = false;
    recordStartedAt = Date.now();
    await attachVideoPreview(videoStream.value);
    clearRecordLimitTimer();
    recordLimitTimer = setTimeout(() => {
      stopVideoRecording();
    }, VIDEO_NOTE_MAX_SECONDS * 1000);
  } catch (error) {
    recordingStartPending = false;
    pendingAutoSend = false;
    showMediaError(error);
  }
};

const stopVideoRecording = async ({ discard = false } = {}) => {
  if (discard) discardVideoOnStop = true;
  if (!isVideoRecording.value || !videoRecorder.value || videoRecorder.value.state === 'inactive') {
    stopMediaStream(videoStream, 'video');
    isVideoRecording.value = false;
    return;
  }
  try {
    videoRecorder.value.stop();
  } catch (_) {
    isVideoRecording.value = false;
    stopMediaStream(videoStream, 'video');
  }
};

function onAttachInputChange(event) {
  plusOpen.value = false;
  unbindPlusOutside();
  const files = event.target?.files;
  if (files && files.length > 0) {
    addAttachment(files[0]);
  }
  slotMode.value = 'send';
  if (event.target) event.target.value = '';
}

const handleFileUpload = () => {
  if (!props.canAttach || !props.canSend || !chatCaps.value.send_file) return;
  const fileInput = attachInputRef.value;
  if (!fileInput) return;
  fileInput.value = '';
  fileInput.click();
};

const addAttachment = (file, kindHint = '') => {
  if (isMediaTooLarge(file.size)) {
    ElMessage.error(t('chat.mediaTooLarge', { max: Math.round(MEDIA_MAX_BYTES / (1024 * 1024)) }));
    return;
  }
  const kind = detectAttachmentKind({
    filename: file.name,
    mimetype: file.type,
    hint: kindHint
  });
  if (localAttachments.value.length > 0) {
    localAttachments.value.forEach((att) => {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    });
  }
  const attachment = {
    file,
    name: file.name,
    size: file.size,
    type: file.type,
    kind,
    previewUrl: null
  };
  if (file.type.startsWith('image/') || file.type.startsWith('audio/') || file.type.startsWith('video/')) {
    attachment.previewUrl = URL.createObjectURL(file);
  }
  const updatedAttachments = [attachment];
  localAttachments.value = updatedAttachments;
  emit('update:attachments', updatedAttachments);
  slotMode.value = 'send';
};

const removeAttachment = (index) => {
  const attachment = localAttachments.value[index];
  if (attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
  const updatedAttachments = localAttachments.value.filter((_, i) => i !== index);
  localAttachments.value = updatedAttachments; // Обновляем локальное состояние
  emit('update:attachments', updatedAttachments); // Обновляем состояние в родителе
};

// --- Очистка ввода --- 
const clearInput = () => {
  emit('update:newMessage', ''); // Очищаем текстовое поле через emit
  // Очищаем локальные превью и родительское состояние
  localAttachments.value.forEach(att => {
      if (att.previewUrl) {
          URL.revokeObjectURL(att.previewUrl);
      }
  });
  localAttachments.value = [];
  emit('update:attachments', []);
  nextTick(adjustTextareaHeight); // Сбросить высоту textarea
};

const handleKeyboardToggle = () => {
  if (messageInputRef.value) {
    messageInputRef.value.focus();
  }
};

const isSendDisabled = computed(() => {
  if (props.isLoading || !props.canSend) return true;
  if (localAttachments.value.length > 0) return false;
  if (!chatCaps.value.send_text) return true;
  return !String(props.newMessage || '').trim();
});

function isModeAllowed(mode) {
  if (mode === 'send') return true;
  if (!props.canAttach) return false;
  if (mode === 'file') return chatCaps.value.send_file;
  if (mode === 'audio') return chatCaps.value.send_audio;
  if (mode === 'video_note') return chatCaps.value.send_video;
  if (mode === 'phone') return chatCaps.value.send_call;
  return false;
}

const extraSlotModes = computed(() => SLOT_MODES.filter((mode) => mode !== 'send' && isModeAllowed(mode)));
const composerExtraSlotModes = computed(() => extraSlotModes.value.filter((mode) => mode !== 'phone'));
const showExternalPhoneButton = computed(() => isModeAllowed('phone'));
const plusMenuModes = computed(() => {
  const extras = composerExtraSlotModes.value;
  if (slotMode.value === 'send') return extras;
  return extras.map((mode) => (mode === slotMode.value ? 'send' : mode));
});
const showPlusButton = computed(() => composerExtraSlotModes.value.length > 0);
const activeSlotMode = computed(() => (isComposerMobile.value && slotMode.value !== 'phone' ? slotMode.value : 'send'));

function extraSlotDisabled(mode) {
  if (!props.canSend || props.isLoading) return true;
  if (isAudioRecording.value) return mode !== 'audio';
  if (isVideoRecording.value) return mode !== 'video_note';
  if (mode === 'file') return !chatCaps.value.send_file;
  if (mode === 'audio') return !chatCaps.value.send_audio;
  if (mode === 'video_note') return !chatCaps.value.send_video;
  if (mode === 'phone') return !chatCaps.value.send_call;
  return false;
}

function isSlotActionDisabled(mode) {
  if (mode === 'send') return isSendDisabled.value;
  return extraSlotDisabled(mode);
}

function slotTitle(mode) {
  if (mode === 'file') return t('chat.attachFile');
  if (mode === 'audio') return t('chat.composerAudio');
  if (mode === 'video_note') return t('chat.composerVideoNote');
  if (mode === 'phone') return t('chat.composerCall');
  return t('chat.sendMessage');
}

function updatePlusWidgetPos() {
  const el = plusButtonRef.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  plusWidgetStyle.value = {
    left: `${Math.max(8, r.left)}px`,
    bottom: `${Math.max(8, window.innerHeight - r.top + 8)}px`
  };
}

function unbindPlusOutside() {
  document.removeEventListener('mousedown', closePlusFromOutside);
}

function togglePlus() {
  if (isAudioRecording.value || isVideoRecording.value) return;
  plusOpen.value = !plusOpen.value;
  if (plusOpen.value) {
    nextTick(() => {
      updatePlusWidgetPos();
      document.addEventListener('mousedown', closePlusFromOutside);
    });
  } else {
    unbindPlusOutside();
  }
}

function selectSlotMode(mode) {
  if (mode === 'file') {
    handleFileUpload();
    return;
  }
  plusOpen.value = false;
  unbindPlusOutside();
  if (localAttachments.value.length > 0 && (mode === 'audio' || mode === 'video_note')) {
    ElMessage.warning(t('chat.removeFileBeforeRecord'));
    return;
  }
  slotMode.value = mode;
}

function closePlusFromOutside(event) {
  if (!plusOpen.value) return;
  if (plusButtonRef.value?.contains(event.target)) return;
  if (plusWidgetRef.value?.contains(event.target)) return;
  plusOpen.value = false;
  unbindPlusOutside();
}

function onComposerKeydown(event) {
  if (event.key === 'Escape') {
    plusOpen.value = false;
    unbindPlusOutside();
  }
}

function resetSlotAfterMedia() {
  slotMode.value = chatCaps.value.send_text ? 'send' : slotMode.value;
}

function maybeAutoSendRecord() {
  if (!pendingAutoSend) return;
  pendingAutoSend = false;
  nextTick(() => {
    sendMessage();
    resetSlotAfterMedia();
  });
}

function cancelRecording() {
  pendingAutoSend = false;
  recordingStartPending = false;
  plusOpen.value = false;
  unbindPlusOutside();
  stopAudioRecording({ discard: true });
  stopVideoRecording({ discard: true });
}

function clearSlotHoldListeners() {
  document.removeEventListener('mouseup', onSlotPointerUp);
  document.removeEventListener('touchend', onSlotPointerUp);
  document.removeEventListener('touchcancel', onSlotPointerUp);
}

function resetSlotHoldState() {
  if (slotHoldTimer) {
    clearTimeout(slotHoldTimer);
    slotHoldTimer = null;
  }
  slotHoldActive = false;
  clearSlotHoldListeners();
}

async function onSlotPointerUp() {
  if (slotHoldTimer) {
    clearTimeout(slotHoldTimer);
    slotHoldTimer = null;
  }
  clearSlotHoldListeners();
  if (pointerAction === 'send') return;
  if (!slotHoldActive) {
    if (pointerAction === 'audio' || pointerAction === 'video_note') {
      ElMessage.info(t('chat.holdToRecord'));
    }
    return;
  }
  slotHoldActive = false;
  if (recordingStartPending && !isAudioRecording.value && !isVideoRecording.value) {
    recordingStartPending = false;
    pendingAutoSend = false;
    stopMediaStream(audioStream, 'audio');
    stopMediaStream(videoStream, 'video');
    return;
  }
  if (isVideoRecording.value) await stopVideoRecording();
  else if (isAudioRecording.value) await stopAudioRecording();
}

function onSlotPointerDown(mode = 'send', event) {
  if (mode === 'file') return;
  event?.preventDefault();
  if (!props.canSend || props.isLoading) return;
  plusOpen.value = false;
  unbindPlusOutside();
  pointerAction = mode;
  if (mode === 'send') {
    if (!isSendDisabled.value) sendMessage();
    return;
  }
  if (mode === 'phone') {
    eventBus.emit('open-voice-call');
    slotMode.value = 'send';
    return;
  }
  if (localAttachments.value.length > 0) {
    ElMessage.warning(t('chat.removeFileBeforeRecord'));
    return;
  }
  slotHoldActive = false;
  slotHoldTimer = setTimeout(async () => {
    slotHoldActive = true;
    pendingAutoSend = true;
    if (mode === 'audio') await startAudioRecording();
    else if (mode === 'video_note') await startVideoRecording();
  }, HOLD_MS);
  document.addEventListener('mouseup', onSlotPointerUp);
  document.addEventListener('touchend', onSlotPointerUp);
  document.addEventListener('touchcancel', onSlotPointerUp);
}

const sendMessage = () => {
  if (isSendDisabled.value) return;
  const files = localAttachments.value.slice(0, 1).map((att) => {
    const file = att.file;
    if (att.kind) file.attachmentKind = att.kind;
    return file;
  });
  const isMediaSend = files.some((file) => file.attachmentKind === ATTACHMENT_KINDS.AUDIO || file.attachmentKind === ATTACHMENT_KINDS.VIDEO_NOTE);
  emit('send-message', {
      message: isMediaSend ? '' : props.newMessage,
      attachments: files
  });
  if (props.clearOnSend) {
    if (isMediaSend) {
      localAttachments.value.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
      localAttachments.value = [];
      emit('update:attachments', []);
    } else {
      clearInput();
    }
    nextTick(adjustTextareaHeight);
  }
  if (isMediaSend) resetSlotAfterMedia();
};

async function loadChatCaps() {
  try {
    const { data } = await api.get('/chat/capabilities', {
      headers: { 'Cache-Control': 'no-store' }
    });
    if (data?.success && data.data) {
      chatCaps.value = { ...cloneDefaultCaps(), ...data.data };
    } else {
      chatCaps.value = cloneDefaultCaps();
    }
  } catch {
    chatCaps.value = cloneDefaultCaps();
  }
  if (!isModeAllowed(slotMode.value)) slotMode.value = 'send';
}

// --- Изменение размера блоков ---
const messagesWidth = ref(70); // Начальная ширина блока истории (в процентах)
const inputWidth = ref(30); // Начальная ширина блока ввода (в процентах)
const isResizing = ref(false);
const resizeStartX = ref(0);
const resizeStartWidth = ref(0);

// Определяем, является ли устройство мобильным
const isMobile = ref(false);

// Функция для проверки мобильного устройства
const checkMobile = () => {
  isMobile.value = window.innerWidth <= 1024;
  const composerMobile = window.innerWidth <= 768;
  if (isComposerMobile.value && !composerMobile) {
    slotMode.value = 'send';
    plusOpen.value = false;
    unbindPlusOutside();
  }
  isComposerMobile.value = composerMobile;
  if (props.embedded) {
    messagesWidth.value = 100;
    inputWidth.value = 100;
    return;
  }
  if (isMobile.value) {
    // На мобильных устройствах устанавливаем ширину в 100%
    messagesWidth.value = 100;
    inputWidth.value = 100;
  } else {
    // На десктопе используем стандартные значения
    if (messagesWidth.value === 100) {
      messagesWidth.value = 70;
      inputWidth.value = 30;
    }
  }
};

// --- visualViewport: подгонка под мобильную клавиатуру (особенно iOS Safari) ---
const KEYBOARD_OPEN_PX = 80;
let blurResetTimer = null;

const isMobileViewport = () => window.innerWidth <= 768;

const getChatContainer = () => messagesContainer.value?.closest('.chat-container') || null;

const resetPageScroll = () => {
  window.scrollTo(0, 0);
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
};

const resetContainerHeight = () => {
  const container = getChatContainer();
  if (container) {
    container.style.height = '';
    container.style.maxHeight = '';
  }
};

const getKeyboardInset = () => {
  const vv = window.visualViewport;
  if (!vv) return 0;
  // iOS: layout viewport часто не сжимается; inset = разница + offsetTop
  return Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
};

const syncChatToViewport = () => {
  if (!isMobileViewport() || !window.visualViewport) return;
  const vv = window.visualViewport;
  const container = getChatContainer();
  if (!container) return;

  const keyboardInset = getKeyboardInset();
  if (keyboardInset > KEYBOARD_OPEN_PX) {
    // Не vv.height целиком (игнорирует шапку) — только видимая зона от верха контейнера
    const top = container.getBoundingClientRect().top;
    const available = Math.max(120, Math.floor(vv.height - (top - vv.offsetTop)));
    container.style.height = `${available}px`;
    container.style.maxHeight = `${available}px`;
    resetPageScroll();
  } else {
    resetContainerHeight();
    resetPageScroll();
  }
  nextTick(() => scrollToBottom());
};

const onViewportChange = () => {
  syncChatToViewport();
};

onMounted(() => {
  checkMobile();
  loadChatCaps();
  window.addEventListener('resize', checkMobile);
  window.addEventListener('resize', updatePlusWidgetPos);
  document.addEventListener('keydown', onComposerKeydown);
  adjustTextareaHeight();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onViewportChange);
    window.visualViewport.addEventListener('scroll', onViewportChange);
  }
});

onUnmounted(() => {
  window.removeEventListener('resize', checkMobile);
  window.removeEventListener('resize', updatePlusWidgetPos);
  document.removeEventListener('keydown', onComposerKeydown);
  unbindPlusOutside();
  resetSlotHoldState();
  clearRecordLimitTimer();
  pendingAutoSend = false;
  recordingStartPending = false;
  stopAudioRecording({ discard: true });
  stopVideoRecording({ discard: true });
  localAttachments.value.forEach((att) => {
    if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
  });
  if (blurResetTimer) clearTimeout(blurResetTimer);
  if (window.visualViewport) {
    window.visualViewport.removeEventListener('resize', onViewportChange);
    window.visualViewport.removeEventListener('scroll', onViewportChange);
  }
  resetContainerHeight();
});

const startResize = (e) => {
  isResizing.value = true;
  
  document.addEventListener('mousemove', handleResize);
  document.addEventListener('mouseup', stopResize);
  document.addEventListener('touchmove', handleResize);
  document.addEventListener('touchend', stopResize);
  
  e.preventDefault();
};

const handleResize = (e) => {
  if (!isResizing.value) return;
  
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const chatContainer = document.querySelector('.chat-container');
  if (!chatContainer) return;
  
  const containerRect = chatContainer.getBoundingClientRect();
  const containerWidth = containerRect.width;
  const mouseX = clientX - containerRect.left; // Позиция курсора относительно левого края контейнера
  
  // Вычисляем процент ширины блока истории от позиции курсора
  const newMessagesWidth = (mouseX / containerWidth) * 100;
  
  // Ограничиваем минимальную и максимальную ширину (от 20% до 80%)
  const clampedWidth = Math.max(20, Math.min(80, newMessagesWidth));
  
  messagesWidth.value = clampedWidth;
  inputWidth.value = 100 - clampedWidth;
};

const stopResize = () => {
  isResizing.value = false;
  document.removeEventListener('mousemove', handleResize);
  document.removeEventListener('mouseup', stopResize);
  document.removeEventListener('touchmove', handleResize);
  document.removeEventListener('touchend', stopResize);
};

// --- Прокрутка и UI --- 
const scrollToBottom = () => {
  if (messagesContainer.value) {
    // Используем nextTick для ожидания обновления DOM
    nextTick(() => {
        messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
    });
  }
};

// Вызываем scrollToBottom при изменении количества сообщений
watch(() => props.messages.length, () => {
  scrollToBottom();
}, { flush: 'post' });

// Авто-скролл при потоковом обновлении последнего сообщения (стриминг ИИ)
watch(
  () => {
    const msgs = props.messages;
    if (!msgs.length) return '';
    const last = msgs[msgs.length - 1];
    return last?.content?.length || 0;
  },
  () => {
    const el = messagesContainer.value;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 150;
    if (atBottom) scrollToBottom();
  },
  { flush: 'post' }
);

// Обработчик скролла для подгрузки сообщений
const handleScroll = () => {
  const element = messagesContainer.value;
  if (element && element.scrollTop === 0 && props.hasMoreMessages) {
    emit('load-more');
  }
};

const handleFocus = () => {
  if (!isMobileViewport()) return;
  // iOS: клавиатура и auto-zoom анимируются ~250–350ms
  setTimeout(() => {
    syncChatToViewport();
    scrollToBottom();
    resetPageScroll();
  }, 300);
};

const handleBlur = () => {
  if (!isMobileViewport()) return;
  if (blurResetTimer) clearTimeout(blurResetTimer);
  // iOS закрывает клавиатуру дольше Android — двойной сброс
  blurResetTimer = setTimeout(() => {
    resetContainerHeight();
    resetPageScroll();
    nextTick(() => scrollToBottom());
    setTimeout(() => {
      resetContainerHeight();
      resetPageScroll();
      syncChatToViewport();
      scrollToBottom();
    }, 350);
  }, 100);
};

// Форматирование размера файла
const formatFileSize = (bytes) => {
  if (bytes === 0) return t('common.fileSize.zero');
  const k = 1024;
  const sizes = [
    t('common.fileSize.bytes'),
    t('common.fileSize.kb'),
    t('common.fileSize.mb'),
    t('common.fileSize.gb'),
  ];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

// --- Автоматическое изменение высоты textarea ---
const INPUT_SINGLE_LINE_HEIGHT = 36;
const INPUT_MAX_HEIGHT = 280;
const INPUT_MAX_HEIGHT_MOBILE = 96;

function inputMaxHeight() {
  if (typeof window !== 'undefined' && isMobileViewport()) return INPUT_MAX_HEIGHT_MOBILE;
  return INPUT_MAX_HEIGHT;
}

const isMultilineInput = ref(false);
// На телефоне многострочное поле шире однострочного: без порога текст снова влезает в 1 строку и раскладка прыгает
let multilineFromLength = 0;

const adjustTextareaHeight = () => {
  const textarea = messageInputRef.value;
  if (!textarea) return;

  const value = String(textarea.value || props.newMessage || '');
  textarea.style.height = 'auto';
  if (!value.includes('\n') && !value) {
    isMultilineInput.value = false;
    textarea.style.height = `${INPUT_SINGLE_LINE_HEIGHT}px`;
    return;
  }
  const measured = Math.max(textarea.scrollHeight, INPUT_SINGLE_LINE_HEIGHT);
  const keepMobileMultiline = isComposerMobile.value
    && isMultilineInput.value
    && value.length >= multilineFromLength;
  const shouldExpand =
    keepMobileMultiline
    || measured > INPUT_SINGLE_LINE_HEIGHT + 2
    || value.includes('\n');

  if (shouldExpand && !isMultilineInput.value) multilineFromLength = value.length;
  isMultilineInput.value = shouldExpand;

  nextTick(() => {
    const el = messageInputRef.value;
    if (!el) return;
    if (!shouldExpand) {
      el.style.height = `${INPUT_SINGLE_LINE_HEIGHT}px`;
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, INPUT_SINGLE_LINE_HEIGHT), inputMaxHeight())}px`;
  });
};

watch(() => props.newMessage, () => {
  // Черновик рассылки / AI подставляют текст снаружи — без этого поле остаётся в 1 строку
  nextTick(adjustTextareaHeight);
});

watch(
  [isAuthenticated, () => userAccessLevel.value?.level],
  () => {
    loadChatCaps();
  }
);

function onEnterKey(event) {
  // Shift+Enter — новая строка; Enter — отправка только в режиме самолётика
  if (event.shiftKey) {
    return;
  }
  if (slotMode.value !== 'send') return;
  event.preventDefault();
  sendMessage();
}

// Вызываем при изменении текста
const handleInput = (event) => {
  emit('update:newMessage', event.target.value);
  if (props.centerWhenEmpty && String(event.target.value || '').trim()) composerDropped.value = true;
  adjustTextareaHeight();
};

watch(() => props.welcome, () => {
  composerDropped.value = false;
});

const selectedMessageIds = ref([]);

function toggleSelectMessage(id) {
  if (selectedMessageIds.value.includes(id)) {
    selectedMessageIds.value = selectedMessageIds.value.filter(mid => mid !== id);
  } else {
    selectedMessageIds.value.push(id);
  }
}

function toggleAiOrchestrator() {
  emit('toggle-ai-orchestrator');
}

</script>

<style scoped>
.chat-container {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  height: 100%;
  max-height: 100%;
  min-height: 0;
  min-width: 0;
  max-width: 100%;
  width: 100%;
  position: relative;
  overflow: hidden;
  --chat-column-width: 680px;
}

.chat-container--composer-only {
  grid-template-rows: auto;
  height: auto;
  max-height: none;
  flex: 0 0 auto;
  overflow: visible;
}

.chat-container--composer-only .chat-input {
  grid-row: 1;
}

.chat-container--landing {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 12px;
}

.chat-landing {
  width: 100%;
  max-width: var(--chat-column-width);
  box-sizing: border-box;
  padding: 0 8px;
}

.chat-landing--above {
  grid-row: 1;
  align-self: end;
  justify-self: center;
  min-height: 0;
  max-height: 100%;
  overflow-y: auto;
  padding-bottom: 12px;
}

.chat-landing__welcome {
  text-align: center;
}

.chat-landing__title {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 600;
  line-height: 1.3;
  color: #111827;
}

.chat-landing__content {
  margin-top: 10px;
  font-size: 15px;
  line-height: 1.5;
  color: #374151;
}

.chat-landing__content :deep(p) {
  margin: 0 0 0.5em;
}

.chat-landing__content :deep(p:last-child) {
  margin-bottom: 0;
}

.chat-landing__buttons,
.chat-landing__texts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 14px;
}

.chat-landing__texts {
  flex-direction: column;
  align-items: center;
}

.chat-landing__branch {
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: var(--color-primary, #111827);
  color: #fff;
  font: inherit;
  line-height: normal;
  text-decoration: none;
  cursor: pointer;
}

a.chat-landing__branch:hover,
a.chat-landing__branch:visited {
  color: #fff;
}

.chat-landing__text {
  border: none;
  background: transparent;
  color: var(--color-primary, #1a1a1a);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.chat-container--landing .chat-input {
  width: 100%;
  max-width: var(--chat-column-width);
  position: relative;
  bottom: auto;
}

.chat-messages {
  grid-row: 1;
  width: 100% !important;
  flex: unset !important;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  padding: var(--spacing-md);
  min-height: 0;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  background-color: #ffffff;
  scrollbar-width: none;
  -ms-overflow-style: none;
  display: flex;
  flex-direction: column;
}

.chat-messages-inner {
  margin-top: auto;
  width: 100%;
  min-width: 0;
}

.chat-container--embedded .chat-messages::-webkit-scrollbar,
.chat-messages::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.chat-input {
  grid-row: 2;
  position: relative;
  width: 100% !important;
  max-width: 100%;
  height: auto !important;
  min-height: 0;
  min-width: 0;
  flex-shrink: 0;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
  gap: 6px;
  box-sizing: border-box;
  background: #fff;
  border-top: none;
  display: flex;
  flex-direction: column;
  overflow: visible;
}

.chat-compose-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  flex-shrink: 0;
}

.chat-compose-row:has(.input-shell--multiline) {
  align-items: flex-end;
}

.input-shell {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  background: #fff;
  border: 1px solid #dde3ea;
  border-radius: 24px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
  box-sizing: border-box;
}

.input-shell--multiline {
  align-items: flex-end;
  padding-bottom: 4px;
}

.input-shell:focus-within {
  border-color: #b8c0cc;
  box-shadow: 0 0 0 3px rgba(51, 65, 85, 0.08);
}

.ai-inline-btn,
.plus-button,
.send-button {
  align-self: center;
  margin: 0;
}

.input-shell--multiline .ai-inline-btn,
.input-shell--multiline .plus-button,
.input-shell--multiline .send-button,
.input-shell--multiline .slot-inline {
  align-self: flex-end;
  margin-bottom: 0;
}

.ai-inline-btn {
  min-width: 36px;
  width: auto;
  height: 36px;
  padding: 0 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #64748b;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: color 0.18s ease, background-color 0.18s ease;
}

.ai-inline-btn__label {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1;
}

.ai-inline-btn:hover:not(:disabled) {
  color: #334155;
  background: rgba(15, 23, 42, 0.05);
}

.ai-inline-btn.is-active {
  color: #fff;
  background: #1a5f9e;
}

.ai-inline-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.input-shell textarea {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 36px;
  min-height: 36px;
  max-height: 280px;
  border: none;
  background: transparent;
  border-radius: 0;
  resize: none;
  outline: none;
  font-size: var(--font-size-md);
  line-height: 36px;
  padding: 0 4px;
  margin: 0;
  color: var(--color-dark);
  overflow-y: hidden;
  box-sizing: border-box;
  vertical-align: middle;
  /* Перенос и в одну строку: длинный текст растит поле вверх, а не уезжает вбок */
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  overflow-x: hidden;
}

.input-shell textarea::placeholder {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.input-shell--multiline textarea {
  line-height: 20px;
  padding: 8px 4px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  scrollbar-width: thin;
  -ms-overflow-style: auto;
}

.input-shell--multiline textarea::-webkit-scrollbar {
  display: block;
  width: 4px;
}

.input-shell textarea:focus {
  outline: none;
  box-shadow: none;
}

.record-status {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--font-size-sm);
  color: #64748b;
  padding: 4px;
}

.record-status__text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.video-note-live {
  position: relative;
  width: 120px;
  height: 120px;
  flex-shrink: 0;
  border-radius: 50%;
  overflow: hidden;
  background: #111;
  box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.55), 0 2px 10px rgba(0, 0, 0, 0.2);
  clip-path: circle(50% at 50% 50%);
  -webkit-clip-path: circle(50% at 50% 50%);
}

.video-note-live__media {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  /* зеркало как в selfie-превью TG/WhatsApp */
  transform: scaleX(-1);
}

.video-note-live__ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.35);
  pointer-events: none;
  animation: video-note-live-pulse 1.4s ease-in-out infinite;
}

@keyframes video-note-live-pulse {
  0%, 100% { box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.35); }
  50% { box-shadow: inset 0 0 0 3px rgba(220, 38, 38, 0.65); }
}

.voice-live {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 160px;
  height: 48px;
  padding: 8px 12px;
  border-radius: 18px;
  background: rgba(220, 38, 38, 0.1);
  box-sizing: border-box;
  flex-shrink: 0;
}

.voice-live__bar {
  flex: 1;
  min-width: 2px;
  max-width: 4px;
  border-radius: 2px;
  background: #dc2626;
  align-self: center;
  transition: height 0.05s linear;
}

.record-status__hint {
  color: #94a3b8;
}

.chat-icon {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.send-button,
.send-button.slot-icon-btn {
  width: 44px;
  height: 44px;
  padding: 0;
  margin-right: 6px;
  border: 1px solid #dde3ea;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: #64748b;
  background: #fff;
  box-shadow: none;
  box-sizing: border-box;
  transition: border-color 0.2s ease, color 0.18s ease, opacity 0.15s ease;
  touch-action: manipulation;
  user-select: none;
}

.send-button .chat-icon {
  width: 22px;
  height: 22px;
}

.send-button:hover:not(:disabled),
.send-button.slot-icon-btn:hover:not(:disabled) {
  border-color: #b8c0cc;
  background: #fff;
  color: #334155;
}

.send-button:disabled,
.send-button.slot-icon-btn:disabled {
  background: #fff;
  opacity: 0.4;
  cursor: not-allowed;
}

.chat-compose-row:has(.input-shell:focus-within) .send-button.slot-icon-btn {
  border-color: #b8c0cc;
  box-shadow: 0 0 0 3px rgba(51, 65, 85, 0.08);
}

.chat-compose-row:has(.input-shell--multiline) .send-button {
  align-self: flex-end;
  margin-bottom: 4px;
}

.send-button.recording,
.send-button.slot-icon-btn.recording {
  background: #fff;
  color: #334155;
  animation: record-pulse 1.2s ease-in-out infinite;
}

.send-button.recording--video,
.send-button.slot-icon-btn.recording--video {
  background: #fff;
  color: #1e293b;
}

.send-icon {
  margin-left: 2px;
}

.send-button .send-icon {
  margin-left: 0;
  transform: translate(-1px, 1px);
}

.slot-cluster {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.chat-attach-input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
  opacity: 0;
}

.slot-inline {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.slot-icon-btn {
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: #64748b;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.slot-icon-btn .chat-icon {
  width: 22px;
  height: 22px;
}

.slot-icon-btn:hover:not(:disabled) {
  color: #334155;
  background: transparent;
}

.slot-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.slot-icon-btn.recording {
  color: #334155;
  animation: record-pulse 1.2s ease-in-out infinite;
}

.external-phone-btn.slot-icon-btn {
  width: 44px;
  height: 44px;
  align-self: center;
  border: 1px solid #dde3ea;
  border-radius: 50%;
  background: #fff;
  box-shadow: none;
  transition: border-color 0.2s ease, color 0.18s ease;
}

.external-phone-btn.slot-icon-btn:hover:not(:disabled) {
  border-color: #b8c0cc;
  background: #fff;
  box-shadow: none;
}

.chat-compose-row:has(.input-shell:focus-within) .external-phone-btn.slot-icon-btn {
  border-color: #b8c0cc;
  box-shadow: 0 0 0 3px rgba(51, 65, 85, 0.08);
}

.chat-compose-row:has(.input-shell--multiline) .external-phone-btn {
  align-self: flex-end;
  margin-bottom: 4px;
}

.plus-button {
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: #64748b;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.plus-button:hover:not(:disabled) {
  color: #334155;
  background: transparent;
}

.plus-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.plus-widget {
  position: fixed;
  display: flex;
  flex-direction: row;
  gap: 8px;
  padding: 6px;
  border-radius: 24px;
  background: #fff;
  border: 1px solid #dde3ea;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
  z-index: 4000;
}

.plus-widget__btn {
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: #334155;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.plus-widget__btn:hover {
  background: transparent;
  color: #0f172a;
}

.plus-widget__btn--active {
  color: var(--color-primary);
}

.send-button--mode,
.send-button.slot-icon-btn.send-button--mode {
  background: #fff;
  color: #64748b;
}

.send-button.slot-icon-btn.send-button--mode:hover:not(:disabled) {
  color: #334155;
}

.record-cancel-btn {
  border: none;
  background: transparent;
  color: #64748b;
  font-size: var(--font-size-sm);
  cursor: pointer;
  padding: 0 4px;
}

@keyframes record-pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}

.attachment-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 2px 0;
  max-height: 200px;
  overflow-y: auto;
  flex-shrink: 0;
}

.preview-item {
  position: relative;
  display: flex;
  align-items: center;
  background-color: var(--color-light);
  border-radius: var(--radius-md);
  padding: 4px 8px;
  font-size: var(--font-size-sm);
}

.preview-item--video-note {
  background: transparent;
  padding: 0;
  border-radius: 50%;
  overflow: visible;
}

.preview-item--video-note :deep(.video-note) {
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.15);
}

.preview-item--voice {
  background: transparent;
  padding: 0;
  align-items: stretch;
}

.preview-item--voice :deep(.voice) {
  min-width: 180px;
  max-width: 240px;
  padding: 6px 10px 6px 6px;
}

.preview-item--video-note .remove-attachment-btn,
.preview-item--voice .remove-attachment-btn {
  position: absolute;
  top: -6px;
  right: -6px;
  z-index: 2;
}

.image-preview {
  width: 40px;
  height: 40px;
  object-fit: cover;
  border-radius: var(--radius-sm);
  margin-right: 8px;
}

.audio-preview,
.video-preview,
.file-preview {
  display: flex;
  align-items: center;
  gap: 5px;
}

.remove-attachment-btn {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 18px;
  height: 18px;
  background-color: rgba(0, 0, 0, 0.6);
  color: white;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 1;
  padding: 0;
}

@media (min-width: 769px) {
  .input-shell {
    padding-left: 8px;
    padding-right: 8px;
  }

  .input-shell textarea {
    padding-left: 8px;
  }

  .input-shell--multiline textarea {
    padding-left: 8px;
  }
}

@media (min-width: 1025px) {
  .chat-messages,
  .chat-input {
    width: 100% !important;
    max-width: var(--chat-column-width);
    margin-left: auto;
    margin-right: auto;
  }

  .chat-container--embedded {
    --chat-column-width: 720px;
  }
}

@media (max-width: 768px) {
  .chat-container .chat-input {
    position: sticky;
    bottom: 0;
    left: auto;
    right: auto;
    z-index: 20;
    width: 100% !important;
    max-width: 100%;
    background: #fff;
  }

  .chat-container--landing .chat-input {
    position: relative;
    bottom: auto;
    z-index: auto;
  }

  .chat-container .chat-messages {
    padding-bottom: var(--spacing-md);
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
  }

  /* iOS Safari зумит страницу при focus, если font-size < 16px */
  .input-shell textarea {
    font-size: 16px;
    max-height: min(96px, 30dvh);
  }

  /* Со второй строки: одна рамка — текст во всю ширину сверху, кнопки строкой снизу */
  .chat-compose-row:has(.input-shell--multiline) {
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px solid #dde3ea;
    border-radius: 20px;
    background: #fff;
    box-sizing: border-box;
    transition: border-color 0.2s ease, box-shadow 0.2s ease;
  }

  .chat-compose-row:has(.input-shell--multiline):focus-within {
    border-color: #b8c0cc;
    box-shadow: 0 0 0 3px rgba(51, 65, 85, 0.08);
  }

  .input-shell--multiline {
    display: contents;
  }

  .input-shell--multiline textarea {
    order: -1;
    flex: 1 1 100%;
  }

  .chat-compose-row:has(.input-shell--multiline) .ai-inline-btn,
  .chat-compose-row:has(.input-shell--multiline) .plus-button,
  .chat-compose-row:has(.input-shell--multiline) .external-phone-btn,
  .chat-compose-row:has(.input-shell--multiline) .send-button {
    align-self: center;
    margin-bottom: 0;
  }

  .chat-compose-row:has(.input-shell--multiline) .slot-cluster {
    margin-left: auto;
  }
}

.ai-spinner {
  animation: ai-spin 1s linear infinite;
}

.ai-spinner circle {
  stroke: currentColor;
  stroke-dasharray: 42;
  stroke-dashoffset: 12;
}

@keyframes ai-spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.selected-message {
  background: var(--color-primary-light);
  border-radius: 10px;
}

.admin-select-label {
  display: flex;
  align-items: flex-start;
  padding-top: 14px;
  flex-shrink: 0;
  cursor: pointer;
}

.admin-select-checkbox {
  appearance: none;
  -webkit-appearance: none;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 2px solid color-mix(in srgb, var(--color-primary) 45%, #94a3b8);
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
  flex-shrink: 0;
  display: grid;
  place-content: center;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.admin-select-checkbox::before {
  content: '';
  width: 10px;
  height: 10px;
  transform: scale(0);
  transition: transform 0.12s ease;
  clip-path: polygon(14% 44%, 0 65%, 50% 100%, 100% 16%, 80% 0, 43% 62%);
  background: #fff;
}

.admin-select-checkbox:checked {
  background: var(--color-primary);
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 22%, transparent);
}

.admin-select-checkbox:checked::before {
  transform: scale(1);
}

.admin-select-checkbox:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 55%, transparent);
  outline-offset: 2px;
}

/* Обёртка на всю ширину — чекбокс слева, пузырь справа */
.message-wrapper {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 12px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

.message-wrapper__body {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}


/* TZ package R stack */
@media (max-width: 768px) {
  [class*="grid"], .form-row, .management-blocks, .cards-grid {
    grid-template-columns: 1fr !important;
  }
  .row, .actions, .toolbar, .filters, .form-actions {
    flex-wrap: wrap;
  }
}
</style> 