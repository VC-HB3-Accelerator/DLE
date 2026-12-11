<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <div class="conference-live page-with-close" v-loading="loading">
    <PageCloseButton v-if="showLocalClose" :on-navigate="leaveRoom" />

    <div v-if="session" class="live-meta">
      <h2>{{ session.title || t('contacts.conference.live.untitled') }}</h2>
    </div>

    <div class="live-layout">
      <section
        ref="videoPanelRef"
        class="live-panel video-panel"
        :class="{ 'is-fullscreen': videoFullscreen }"
      >
        <div class="video-panel-head">
          <h3>{{ t('contacts.conference.live.videoTitle') }}</h3>
        </div>
        <div
          class="video-stage-wrap"
          :class="{
            'has-left-dock': showTranscriptDock,
            'has-right-dock': showRightDock,
            'is-narrow': isNarrowLive,
          }"
        >
          <aside
            v-if="showTranscriptDock"
            class="live-dock live-dock--left"
            :style="leftDockStyle"
          >
            <div class="live-side-panel">
              <div class="live-side-panel__head">
                <h3>{{ t('contacts.conference.live.transcriptTitle') }}</h3>
                <button
                  type="button"
                  class="live-side-panel__close"
                  :title="t('contacts.conference.live.transcriptTitle')"
                  :aria-label="t('contacts.conference.live.transcriptTitle')"
                  @click="closeTranscriptDock"
                >
                  <UiGlyph name="times" :size="16" />
                </button>
              </div>
              <div class="transcript-log live-side-panel__body">
                <el-empty
                  v-if="!voiceTranscriptItems.length"
                  :description="t('contacts.conference.live.transcriptEmpty')"
                />
                <div
                  v-for="item in voiceTranscriptItems"
                  :key="`v-${item.id || item._key}`"
                  class="transcript-line"
                >
                  <el-tag size="small">{{ roleLabel(item.role) }}</el-tag>
                  <span>{{ displayVoiceText(item) }}</span>
                  <span v-if="voiceSubtitle(item)" class="chat-original">{{ voiceSubtitle(item) }}</span>
                </div>
              </div>
            </div>
          </aside>
          <div
            v-if="showTranscriptDock && !isNarrowLive"
            class="live-splitter"
            role="separator"
            aria-orientation="vertical"
            @mousedown.prevent="startDockResize('left', $event)"
            @touchstart.prevent="startDockResize('left', $event)"
          />

          <div class="video-stage-center">
            <div class="video-stage-main">
              <div class="video-stage video-stage-split">
                <div class="video-tile">
                  <div class="video-tile-label">{{ t('contacts.conference.live.videoYou') }}</div>
                  <!--
                    Mount без Vue-детей: LiveKit attach/clearContainer ломает vnode
                    (emitsOptions on null) если плейсхолдер внутри того же ref.
                  -->
                  <div class="video-mount-wrap">
                    <div ref="localVideoMount" class="video-mount"></div>
                    <div v-if="!cameraOn && !screenOn" class="video-placeholder small">
                      {{ t('contacts.conference.live.videoStubLocal') }}
                    </div>
                  </div>
                </div>
                <div class="video-tile">
                  <div class="video-tile-label">{{ t('contacts.conference.live.videoPeer') }}</div>
                  <div class="video-mount-wrap">
                    <div ref="remoteVideoMount" class="video-mount"></div>
                    <div v-if="livekitStatus !== 'connected'" class="video-placeholder small">
                      {{ livekitHint }}
                    </div>
                    <div v-else-if="!hasRemoteVideo" class="video-placeholder small">
                      {{ t('contacts.conference.live.videoWaitingPeer') }}
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="interpretCaption" class="interpret-caption interpret-caption--overlay">
                <span class="interpret-caption-label">{{ t('contacts.conference.live.interpretCaption') }}</span>
                <span>{{ interpretCaption }}</span>
              </div>
            </div>

            <div class="video-controls-bar" role="toolbar" :aria-label="t('contacts.conference.live.videoTitle')">
            <button
              type="button"
              class="video-icon-btn"
              :class="{ 'is-on': micOn, 'is-muted': !micOn }"
              :disabled="livekitConnecting || interpretationRunning || mediaBusy"
              :title="micOn ? t('contacts.conference.live.videoMicOff') : t('contacts.conference.live.videoMicOn')"
              :aria-label="micOn ? t('contacts.conference.live.videoMicOff') : t('contacts.conference.live.videoMicOn')"
              @click="toggleMic"
            >
              <UiGlyph :name="micOn ? 'mic' : 'mic-off'" :size="20" />
            </button>
            <button
              type="button"
              class="video-icon-btn"
              :class="{ 'is-on': cameraOn, 'is-muted': !cameraOn }"
              :disabled="livekitConnecting || mediaBusy"
              :title="cameraOn ? t('contacts.conference.live.videoCameraOff') : t('contacts.conference.live.videoCameraOn')"
              :aria-label="cameraOn ? t('contacts.conference.live.videoCameraOff') : t('contacts.conference.live.videoCameraOn')"
              @click="toggleCamera"
            >
              <UiGlyph :name="cameraOn ? 'camera' : 'camera-off'" :size="20" />
            </button>
            <button
              v-if="isEditor"
              type="button"
              class="video-icon-btn"
              :class="{ 'is-on': screenOn }"
              :disabled="livekitConnecting || mediaBusy"
              :title="screenOn ? t('contacts.conference.live.videoScreenOff') : t('contacts.conference.live.videoScreenOn')"
              :aria-label="screenOn ? t('contacts.conference.live.videoScreenOff') : t('contacts.conference.live.videoScreenOn')"
              @click="toggleScreen"
            >
              <UiGlyph name="screen" :size="20" />
            </button>
            <button
              type="button"
              class="video-icon-btn"
              :title="
                videoFullscreen
                  ? t('contacts.conference.live.videoFullscreenExit')
                  : t('contacts.conference.live.videoFullscreen')
              "
              :aria-label="
                videoFullscreen
                  ? t('contacts.conference.live.videoFullscreenExit')
                  : t('contacts.conference.live.videoFullscreen')
              "
              @click="toggleVideoFullscreen"
            >
              <UiGlyph name="expand" :size="20" />
            </button>
            <button
              type="button"
              class="video-icon-btn video-icon-btn--chat"
              :class="{ 'is-on': chatVisible }"
              :title="chatVisible ? t('contacts.conference.live.chatHide') : t('contacts.conference.live.chatShow')"
              :aria-label="chatVisible ? t('contacts.conference.live.chatHide') : t('contacts.conference.live.chatShow')"
              @click="toggleChatPanel"
            >
              <UiGlyph name="chat" :size="20" />
              <span v-if="chatUnread > 0" class="chat-unread-badge" aria-hidden="true">
                {{ chatUnread > 99 ? '99+' : chatUnread }}
              </span>
            </button>
            <el-select
              v-if="canPickListenLanguage"
              :model-value="myListenLanguage"
              filterable
              size="small"
              class="video-lang-select video-lang-select--overlay"
              :loading="langSaving"
              :title="t('contacts.conference.live.listenLanguage')"
              @change="onListenLanguageChange"
            >
              <el-option
                v-for="lang in speechLanguages"
                :key="lang.value"
                :label="lang.label"
                :value="lang.value"
              />
            </el-select>
            <button
              v-if="canUseInterpretation"
              type="button"
              class="video-icon-btn"
              :class="{ 'is-warn': interpretationRunning && interpretStatus === 'connected', 'is-on': !interpretationRunning }"
              :disabled="livekitStatus !== 'connected' || interpretationToggling"
              :title="
                interpretationRunning && interpretStatus === 'connected'
                  ? t('contacts.conference.live.stopInterpretation')
                  : t('contacts.conference.live.startInterpretation')
              "
              :aria-label="
                interpretationRunning && interpretStatus === 'connected'
                  ? t('contacts.conference.live.stopInterpretation')
                  : t('contacts.conference.live.startInterpretation')
              "
              @click="toggleInterpretation"
            >
              <UiGlyph name="globe" :size="20" />
            </button>
            <button
              v-if="interpretationRunning"
              type="button"
              class="video-icon-btn"
              :class="{ 'is-on': transcriptVisible }"
              :title="t('contacts.conference.live.transcriptTitle')"
              :aria-label="t('contacts.conference.live.transcriptTitle')"
              @click="toggleTranscriptSheet"
            >
              <UiGlyph name="file" :size="20" />
            </button>
            <template v-if="isEditor">
              <button
                v-if="agentEnabled && !agentRunning"
                type="button"
                class="video-icon-btn is-on"
                :disabled="livekitStatus !== 'connected' || agentStarting"
                :title="t('contacts.conference.live.startAgent')"
                :aria-label="t('contacts.conference.live.startAgent')"
                @click="startAgent"
              >
                <UiGlyph name="play" :size="20" />
              </button>
              <button
                v-else-if="agentEnabled && agentRunning"
                type="button"
                class="video-icon-btn"
                :class="agentMuted ? 'is-on' : 'is-warn'"
                :disabled="muteSaving"
                :title="agentMuted
                  ? t('contacts.conference.live.unmuteAgent')
                  : t('contacts.conference.live.muteAgent')"
                :aria-label="agentMuted
                  ? t('contacts.conference.live.unmuteAgent')
                  : t('contacts.conference.live.muteAgent')"
                @click="toggleMute"
              >
                <UiGlyph :name="agentMuted ? 'play' : 'pause'" :size="20" />
              </button>
              <button
                type="button"
                class="video-icon-btn"
                :title="agentEnabled
                  ? t('contacts.conference.live.openAgentSettings')
                  : t('contacts.conference.live.agentEnableInSettings')"
                :aria-label="agentEnabled
                  ? t('contacts.conference.live.openAgentSettings')
                  : t('contacts.conference.live.agentEnableInSettings')"
                @click="goAgent"
              >
                <UiGlyph name="settings" :size="20" />
              </button>
              <button
                type="button"
                class="video-icon-btn"
                :class="{ 'is-on': coachVisible }"
                :title="t('contacts.conference.live.coachTitle')"
                :aria-label="t('contacts.conference.live.coachTitle')"
                @click="toggleCoachSheet"
              >
                <UiGlyph name="edit" :size="20" />
              </button>
            </template>
            <button
              v-if="isConferenceHost"
              type="button"
              class="video-icon-btn is-on"
              :disabled="confirmNotifying"
              :title="t('contacts.conference.live.confirmCall')"
              :aria-label="t('contacts.conference.live.confirmCall')"
              @click="confirmCallNotify"
            >
              <UiGlyph name="check" :size="20" />
            </button>
            <button
              v-if="isConferenceHost"
              type="button"
              class="video-icon-btn is-danger"
              :disabled="ending"
              :title="t('contacts.conference.live.end')"
              :aria-label="t('contacts.conference.live.end')"
              @click="endConference"
            >
              <UiGlyph name="stop" :size="20" />
            </button>
            <button
              type="button"
              class="video-icon-btn is-danger"
              :title="t('contacts.conference.live.leave')"
              :aria-label="t('contacts.conference.live.leave')"
              @click="leaveRoom"
            >
              <UiGlyph name="phone" :size="20" />
            </button>
            </div>
          </div>

          <div
            v-if="showRightDock && !isNarrowLive"
            class="live-splitter"
            role="separator"
            aria-orientation="vertical"
            @mousedown.prevent="startDockResize('right', $event)"
            @touchstart.prevent="startDockResize('right', $event)"
          />
          <div
            v-if="showRightDock"
            class="live-dock live-dock--right"
            :style="rightDockStyle"
          >
            <aside v-if="chatVisible" class="live-side-panel">
              <div class="live-side-panel__head">
                <h3>{{ t('contacts.conference.live.chatShow') }}</h3>
                <button
                  type="button"
                  class="live-side-panel__close"
                  :title="t('contacts.conference.live.chatHide')"
                  :aria-label="t('contacts.conference.live.chatHide')"
                  @click="chatVisible = false"
                >
                  <UiGlyph name="times" :size="16" />
                </button>
              </div>
              <div class="chat-compose live-side-panel__compose">
                <el-input
                  v-model="chatDraft"
                  :placeholder="t('contacts.conference.live.chatPlaceholder')"
                  @keyup.enter="sendChat"
                />
                <el-button type="primary" :disabled="!chatDraft.trim()" @click="sendChat">
                  {{ t('common.send') }}
                </el-button>
              </div>
              <div class="chat-log live-side-panel__body">
                <el-empty
                  v-if="!visibleChatItems.length"
                  :description="t('contacts.conference.live.chatEmpty')"
                />
                <div
                  v-for="item in visibleChatItems"
                  :key="item.id || item._key"
                  class="chat-line"
                >
                  <span class="chat-role">{{ roleLabel(item.role) }}</span>
                  <div class="chat-texts">
                    <span>{{ displayChatText(item) }}</span>
                    <span v-if="chatSubtitle(item)" class="chat-original">{{ chatSubtitle(item) }}</span>
                  </div>
                </div>
              </div>
            </aside>

            <aside v-if="isEditor && coachVisible" class="live-side-panel">
              <div class="live-side-panel__head">
                <h3>{{ t('contacts.conference.live.coachTitle') }}</h3>
                <button
                  type="button"
                  class="live-side-panel__close"
                  :title="t('contacts.conference.live.coachTitle')"
                  :aria-label="t('contacts.conference.live.coachTitle')"
                  @click="coachVisible = false"
                >
                  <UiGlyph name="times" :size="16" />
                </button>
              </div>
              <p class="coach-hint">{{ t('contacts.conference.live.coachHint') }}</p>
              <el-input
                v-model="coachDraft"
                type="textarea"
                :rows="3"
                :placeholder="t('contacts.conference.live.coachPlaceholder')"
              />
              <div class="coach-actions">
                <el-button
                  type="primary"
                  :loading="coachSaving"
                  :disabled="!coachDraft.trim()"
                  @click="sendCoach"
                >
                  {{ t('contacts.conference.live.coachSend') }}
                </el-button>
                <el-button
                  :type="pttListening ? 'danger' : 'default'"
                  @mousedown.prevent="startPtt"
                  @mouseup.prevent="stopPtt"
                  @mouseleave="stopPtt"
                  @touchstart.prevent="startPtt"
                  @touchend.prevent="stopPtt"
                >
                  {{ pttListening
                    ? t('contacts.conference.live.pttHold')
                    : t('contacts.conference.live.ptt') }}
                </el-button>
              </div>
              <ul v-if="coachRules.length" class="coach-list">
                <li v-for="rule in coachRules" :key="rule.id">{{ rule.body }}</li>
              </ul>
            </aside>
          </div>
        </div>
        <p v-if="livekitStatus !== 'connected'" class="video-hint">
          {{ t('contacts.conference.live.videoJoinHint') }}
        </p>
        <p v-else-if="!cameraOn && !screenOn" class="video-hint">
          {{ t('contacts.conference.live.videoEnableHint') }}
        </p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import PageCloseButton from '@/components/PageCloseButton.vue';
import UiGlyph from '@/components/UiGlyph.vue';
import conferenceService from '@/services/conferenceService';
import websocketServiceModule from '@/services/websocketService';
import { usePermissions } from '@/composables/usePermissions';
import { useAuthContext } from '@/composables/useAuth';
import { createConferenceRealtimeController } from '@/composables/useConferenceRealtime';
import {
  createConferenceLivekitController,
  captureConferenceCameraTrack,
  attachCapturedPreview
} from '@/composables/useConferenceLivekit';
import { createConferenceInterpretationController } from '@/composables/useConferenceInterpretation';
import {
  displayTextForViewer,
  subtitleTextForViewer
} from '@/utils/conferenceInterpretDisplay';
import { CONFERENCE_SPEECH_LANGUAGES } from '@/shared/conferenceSpeechLanguages';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { isEditor } = usePermissions();
const { userId } = useAuthContext();
const { websocketService } = websocketServiceModule;
const speechLanguages = CONFERENCE_SPEECH_LANGUAGES;
const langSaving = ref(false);

/** Layout может перехватить × и вызвать leaveRoom (с очисткой медиа) */
const registerPageCloseHandler = inject('registerPageCloseHandler', null);
const unregisterPageCloseHandler = inject('unregisterPageCloseHandler', null);
const showLocalClose = !registerPageCloseHandler;

const loading = ref(false);
const session = ref(null);
const chatDraft = ref('');
const chatVisible = ref(false);
const coachVisible = ref(false);
const transcriptVisible = ref(false);
const isNarrowLive = ref(false);
const coachDraft = ref('');
const DOCK_WIDTH_MIN = 180;
const DOCK_WIDTH_MAX = 520;
const DOCK_WIDTH_DEFAULT = 280;
const leftDockWidth = ref(DOCK_WIDTH_DEFAULT);
const rightDockWidth = ref(DOCK_WIDTH_DEFAULT);
const leftDockStyle = computed(() => {
  if (isNarrowLive.value) return {};
  return {
    flex: `0 0 ${leftDockWidth.value}px`,
    width: `${leftDockWidth.value}px`,
    maxWidth: 'none',
  };
});
const rightDockStyle = computed(() => {
  if (isNarrowLive.value) return {};
  return {
    flex: `0 0 ${rightDockWidth.value}px`,
    width: `${rightDockWidth.value}px`,
    maxWidth: 'none',
  };
});

const showTranscriptDock = computed(
  () => interpretationRunning.value && transcriptVisible.value,
);
const showRightDock = computed(
  () => chatVisible.value || (isEditor.value && coachVisible.value),
);

let dockResizeCleanup = null;
let narrowMediaQuery = null;

function syncNarrowLive() {
  isNarrowLive.value = Boolean(narrowMediaQuery?.matches);
}

function closeTranscriptDock() {
  transcriptVisible.value = false;
}

function toggleTranscriptSheet() {
  transcriptVisible.value = !transcriptVisible.value;
  if (transcriptVisible.value) {
    chatVisible.value = false;
    coachVisible.value = false;
  }
}

function toggleChatPanel() {
  chatVisible.value = !chatVisible.value;
  if (chatVisible.value && isNarrowLive.value) {
    transcriptVisible.value = false;
    coachVisible.value = false;
  }
}

function toggleCoachSheet() {
  coachVisible.value = !coachVisible.value;
  if (coachVisible.value && isNarrowLive.value) {
    chatVisible.value = false;
    transcriptVisible.value = false;
  }
}

function clampDockWidth(px) {
  return Math.min(DOCK_WIDTH_MAX, Math.max(DOCK_WIDTH_MIN, Math.round(px)));
}

function clientXFromEvent(event) {
  if (event?.touches?.length) return event.touches[0].clientX;
  if (event?.changedTouches?.length) return event.changedTouches[0].clientX;
  return event?.clientX ?? 0;
}

function startDockResize(side, event) {
  if (dockResizeCleanup) dockResizeCleanup();
  const startX = clientXFromEvent(event);
  const startWidth = side === 'left' ? leftDockWidth.value : rightDockWidth.value;
  const onMove = (ev) => {
    const x = clientXFromEvent(ev);
    const dx = x - startX;
    if (side === 'left') {
      leftDockWidth.value = clampDockWidth(startWidth + dx);
    } else {
      rightDockWidth.value = clampDockWidth(startWidth - dx);
    }
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onUp);
    window.removeEventListener('touchcancel', onUp);
    document.body.classList.remove('conference-dock-resizing');
    dockResizeCleanup = null;
  };
  document.body.classList.add('conference-dock-resizing');
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onUp);
  window.addEventListener('touchcancel', onUp);
  dockResizeCleanup = onUp;
}
const transcriptItems = ref([]);
const coachRules = ref([]);
const agentRunning = ref(false);
const agentEnabled = ref(false);
const agentMuted = ref(false);
const agentStarting = ref(false);
const muteSaving = ref(false);
const coachSaving = ref(false);
const ending = ref(false);
const confirmNotifying = ref(false);
const realtimeStatus = ref('disconnected');
const hostId = ref(null);
const pttListening = ref(false);
const localVideoMount = ref(null);
const remoteVideoMount = ref(null);
const videoPanelRef = ref(null);
const videoFullscreen = ref(false);
const cameraOn = ref(false);
const micOn = ref(false);
const screenOn = ref(false);
const livekitStatus = ref('disconnected');
const livekitConnecting = ref(false);
const mediaBusy = ref(false);
const hasRemoteVideo = ref(false);
const lastInterpretLine = ref(null);
const interpretStatus = ref('disconnected');
const interpretationRunning = ref(false);
const interpretationToggling = ref(false);

watch(interpretationRunning, (on) => {
  if (on) {
    transcriptVisible.value = !isNarrowLive.value;
  } else {
    transcriptVisible.value = false;
  }
});

watch(isNarrowLive, (narrow) => {
  if (!interpretationRunning.value) return;
  if (narrow) transcriptVisible.value = false;
});

let realtime = null;
let interpretation = null;
let livekit = null;
let pollTimer = null;
let recognition = null;
let liveViewActive = false;
let sharedMicStream = null;
let remoteEndedHandled = false;
let interpretationSyncPromise = null;
let interpretationLocallyEnabled = false;
let commandQueue = Promise.resolve();
let agentPlaybackActive = false;
let interpretationPlaybackActive = false;
let interpretReconnectAttempts = 0;
let interpretReconnectTimer = null;
let lastInterpretErrorMsg = '';
const INTERPRET_RECONNECT_MAX = 3;

function syncModelInputGates() {
  // Пока играет перевод — глушим и агента, и вход переводчика (эхо с динамиков).
  const gate = interpretationPlaybackActive || agentPlaybackActive;
  realtime?.setInputMuted(gate);
  interpretation?.setInputMuted(gate);
}

const livekitHint = computed(() => {
  if (livekitStatus.value === 'connecting') return t('contacts.conference.live.videoConnecting');
  if (livekitStatus.value === 'connected') return t('contacts.conference.live.videoWaitingPeer');
  return t('contacts.conference.live.videoStub');
});

const sessionId = computed(() => route.params.sessionId);
const isParticipantRoute = computed(() => route.name === 'conference-participant-live');

/** id сессии: сначала из загруженных данных, иначе из URL */
function resolveConferenceId() {
  const fromSession = Number(session.value?.id);
  if (Number.isInteger(fromSession) && fromSession > 0) return fromSession;
  const fromRoute = Number(sessionId.value);
  if (Number.isInteger(fromRoute) && fromRoute > 0) return fromRoute;
  return null;
}

/** Ведущий сессии по книге (created_by), не по роли editor в матрице. */
const isConferenceHost = computed(() => {
  const uid = userId.value;
  const createdBy = session.value?.created_by;
  if (uid == null || createdBy == null) return false;
  return Number(createdBy) === Number(uid);
});

/** Primary participant = владелец Realtime по ТЗ (contact_user_id). */
const isRealtimePrimary = computed(() => {
  const contactId = session.value?.contact_user_id;
  const uid = userId.value;
  if (contactId == null || uid == null) return false;
  return Number(contactId) === Number(uid);
});

/**
 * Solo-тест в одном браузере: host с ?solo=1 может сам держать Realtime.
 * В обычном 2-browser режиме host только шлёт команды primary.
 */
const isSoloHostRealtime = computed(
  () => isConferenceHost.value && String(route.query.solo || '') === '1'
);

const isHostViewer = computed(() => isConferenceHost.value);

const canUseAgentRealtime = computed(
  () => isRealtimePrimary.value || isHostViewer.value || isSoloHostRealtime.value
);

const interpretationEnabled = computed(
  () => Boolean(session.value?.interpretation_enabled)
);

const canUseInterpretation = computed(
  () => interpretationEnabled.value && (isHostViewer.value || isRealtimePrimary.value)
);

const interpretCaption = computed(() => {
  const line = lastInterpretLine.value;
  if (!line) return '';
  return displayTextForViewer(
    {
      role: line.role,
      text: line.original,
      text_translated: line.translated
    },
    {
      isHostViewer: isHostViewer.value,
      isPrimaryViewer: isRealtimePrimary.value
    }
  );
});

/** Host (created_by) → host_language; primary → guest_language */
const canPickListenLanguage = computed(() => {
  if (!session.value || userId.value == null) return false;
  const uid = Number(userId.value);
  return (
    Number(session.value.created_by) === uid
    || Number(session.value.contact_user_id) === uid
  );
});

const myListenLanguage = computed(() => {
  if (!session.value || userId.value == null) return 'en';
  if (Number(session.value.created_by) === Number(userId.value)) {
    return session.value.host_language || 'ru';
  }
  return session.value.guest_language || 'en';
});

async function onListenLanguageChange(code) {
  const id = resolveConferenceId();
  if (!id || !code || userId.value == null) return;
  const previousGuestLanguage = session.value?.guest_language;
  const previousHostLanguage = session.value?.host_language;
  langSaving.value = true;
  try {
    const isHostActor = Number(session.value?.created_by) === Number(userId.value);
    const payload = isHostActor
      ? { host_language: code }
      : { guest_language: code };
    const data = await conferenceService.updateLanguages(id, payload);
    if (data.session) {
      session.value = { ...session.value, ...data.session };
      const languageChanged = previousGuestLanguage !== session.value.guest_language
        || previousHostLanguage !== session.value.host_language;
      if (languageChanged && interpretationRunning.value && liveViewActive) {
        interpretation?.disconnect();
        await syncInterpretationRuntime();
      }
    }
    if (!liveViewActive) return;
    ElMessage.success(t('contacts.conference.live.listenLanguageSaved'));
  } catch (e) {
    ElMessage.error(
      e?.response?.data?.error || t('contacts.conference.live.listenLanguageError')
    );
  } finally {
    langSaving.value = false;
  }
}

/** Чат: все роли кроме coach (клиент coach не видит) */
const visibleChatItems = computed(() =>
  (transcriptItems.value || []).filter(
    (i) => i.role !== 'host_coach' && Boolean(displayChatText(i))
  )
);

// Непрочитанные в чате: только набранные собеседником (source='chat'), пока панель закрыта.
// История до входа в эфир не считается — граница ставится по первой загрузке.
const chatSeenId = ref(null);
const chatFromPeer = computed(() => {
  const mine = isConferenceHost.value ? 'host' : 'participant';
  return (transcriptItems.value || []).filter(
    (i) => i.source === 'chat' && (i.role === 'host' || i.role === 'participant') && i.role !== mine
  );
});
const chatLastPeerId = computed(() =>
  chatFromPeer.value.reduce((max, i) => Math.max(max, Number(i.id) || 0), 0)
);
const chatUnread = computed(() => {
  if (chatVisible.value || chatSeenId.value == null) return 0;
  return chatFromPeer.value.filter((i) => Number(i.id) > chatSeenId.value).length;
});
watch([chatVisible, chatLastPeerId], ([visible, lastId]) => {
  if (visible && chatSeenId.value != null) chatSeenId.value = lastId;
});

/** Голосовой транскрипт: agent + participant + host (синхрон) */
const voiceTranscriptItems = computed(() =>
  (transcriptItems.value || []).filter((i) => {
    if (i.role === 'agent' || i.role === 'participant') return true;
    if (i.role === 'interpret_to_host') return isHostViewer.value;
    if (i.role === 'interpret_to_primary') return isRealtimePrimary.value;
    return interpretationEnabled.value && i.role === 'host';
  })
);

function roleLabel(role) {
  if (role === 'agent') return t('contacts.conference.live.roleAgent');
  if (role === 'host_coach') return t('contacts.conference.live.roleCoach');
  if (role === 'host') return t('contacts.conference.live.roleHost');
  if (role === 'interpret_to_host') return t('contacts.conference.live.roleParticipant');
  if (role === 'interpret_to_primary') return t('contacts.conference.live.roleHost');
  if (role === 'participant') return t('contacts.conference.live.roleParticipant');
  return t('contacts.conference.live.roleHost');
}

function displayChatText(item) {
  return displayTextForViewer(item, {
    isHostViewer: isHostViewer.value,
    isPrimaryViewer: isRealtimePrimary.value
  });
}

function chatSubtitle(item) {
  const sub = subtitleTextForViewer(item, { isHostViewer: isHostViewer.value });
  if (!sub) return '';
  return t('contacts.conference.live.chatOriginal', { text: sub });
}

function displayVoiceText(item) {
  return displayTextForViewer(item, {
    isHostViewer: isHostViewer.value,
    isPrimaryViewer: isRealtimePrimary.value
  });
}

function voiceSubtitle(item) {
  const sub = subtitleTextForViewer(item, { isHostViewer: isHostViewer.value });
  if (!sub) return '';
  return t('contacts.conference.live.chatOriginal', { text: sub });
}

function applyLive(data) {
  if (!liveViewActive || !data) return;
  const previousGuestLanguage = session.value?.guest_language;
  const previousHostLanguage = session.value?.host_language;
  if (data.session) session.value = data.session;
  if (data.session?.created_by) hostId.value = data.session.created_by;
  const st = String(data.session?.status || '');
  if (st === 'ended' || st === 'cancelled') {
    handleRemoteEnded();
    return;
  }
  if (data.agentEnabled !== undefined) agentEnabled.value = Boolean(data.agentEnabled);
  agentRunning.value = Boolean(data.agentRunning);
  agentMuted.value = Boolean(data.agentMuted);
  if (data.interpretationRunning !== undefined) {
    const previous = interpretationRunning.value;
    interpretationRunning.value = Boolean(data.interpretationRunning);
    if (
      previous !== interpretationRunning.value
      && interpretationLocallyEnabled
      && !interpretationToggling.value
    ) {
      syncInterpretationRuntime().catch(() => {});
    }
  }
  const languageChanged = Boolean(
    data.session
    && previousGuestLanguage
    && previousHostLanguage
    && (
      previousGuestLanguage !== data.session.guest_language
      || previousHostLanguage !== data.session.host_language
    )
  );
  if (
    languageChanged
    && interpretationRunning.value
    && interpretationLocallyEnabled
  ) {
    interpretation?.disconnect();
    syncInterpretationRuntime().catch(() => {});
  }
  if (Array.isArray(data.coachRules)) {
    coachRules.value = data.coachRules;
  }
  if (Array.isArray(data.transcript)) {
    transcriptItems.value = data.transcript;
    if (chatSeenId.value == null) chatSeenId.value = chatLastPeerId.value;
  }
  // Команды Realtime обрабатывает только владелец (primary / solo host)
  if (canUseAgentRealtime.value) {
    for (const cmd of data.pendingCommands || []) {
      commandQueue = commandQueue
        .then(() => handleCommand(cmd))
        .catch((error) => {
          ElMessage.error(
            error?.response?.data?.error
            || error?.message
            || t('contacts.conference.live.realtimeError')
          );
        });
    }
  }
}

async function handleCommand(cmd) {
  if (!cmd?.type || !liveViewActive) return;
  if (cmd.type === 'start_presentation' || cmd.type === 'coach' || cmd.type === 'mute' || cmd.type === 'unmute') {
    try {
      await ensureRealtime();
      if (!liveViewActive) {
        realtime?.disconnect();
        return;
      }
    } catch (e) {
      ElMessage.error(e?.response?.data?.error || e?.message || t('contacts.conference.live.realtimeError'));
      return;
    }
  }
  if (!realtime) return;
  if (cmd.type === 'start_presentation') {
    realtime.startPresentation(cmd.text);
  } else if (cmd.type === 'coach') {
    realtime.applyCoach(cmd.text);
  } else if (cmd.type === 'mute') {
    realtime.setMuted(true);
  } else if (cmd.type === 'unmute') {
    realtime.setMuted(false);
  }
}

function cloneAudioStream(stream) {
  const track = stream?.getAudioTracks?.()[0];
  return track ? new MediaStream([track.clone()]) : null;
}

async function ensureSharedMic({ allowCapture = false } = {}) {
  const current = sharedMicStream?.getAudioTracks?.()[0];
  if (current && current.readyState === 'live') return sharedMicStream;
  sharedMicStream?.getTracks?.().forEach((track) => track.stop());
  sharedMicStream = null;
  if (!allowCapture) return null;
  sharedMicStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });
  return sharedMicStream;
}

function getRealtimeController() {
  if (!realtime) {
    realtime = createConferenceRealtimeController({
      onStatus: (s) => {
        realtimeStatus.value = s;
      },
      onTranscript: (item) => {
        transcriptItems.value.push({
          _key: `${Date.now()}-${Math.random()}`,
          role: item.role,
          text: item.text,
          text_translated: item.text_translated || null
        });
      },
      onError: (err) => {
        ElMessage.error(err?.message || t('contacts.conference.live.realtimeError'));
      },
      onPlaybackChange: (playing) => {
        agentPlaybackActive = Boolean(playing);
        syncModelInputGates();
      }
    });
  }
  return realtime;
}

async function ensureRealtime(existingStream = null, { allowCapture = false } = {}) {
  getRealtimeController();
  if (!realtime.connected) {
    const source = existingStream
      || cloneAudioStream(await ensureSharedMic({ allowCapture }));
    if (!source) {
      throw new Error(t('contacts.conference.live.videoMicError'));
    }
    await realtime.preparePlayback();
    await realtime.connect(sessionId.value, source);
  }
}

async function load() {
  loading.value = true;
  try {
    const live = await conferenceService.getLive(sessionId.value, { drain: false });
    applyLive(live);
    if (!session.value && live.session) {
      session.value = live.session;
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.loadError'));
  } finally {
    loading.value = false;
  }
}

async function pollLive() {
  if (!liveViewActive) return;
  try {
    // Drain только у primary — иначе secondary в multi съест команды
    const live = await conferenceService.getLive(sessionId.value, {
      drain: isRealtimePrimary.value
    });
    applyLive(live);
  } catch {
    /* ignore poll errors */
  }
}

async function sendChat() {
  const text = chatDraft.value.trim();
  if (!text) return;
  chatDraft.value = '';
  const role = isConferenceHost.value ? 'host' : 'participant';
  try {
    const data = await conferenceService.appendTranscript(sessionId.value, { role, text });
    if (data.item) {
      transcriptItems.value = [...transcriptItems.value, data.item];
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.chatError'));
    return;
  }
  // В Realtime чат уходит только у владельца Realtime (primary / solo)
  if (canUseAgentRealtime.value && realtime?.connected) {
    realtime.sendEvent({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }]
      }
    });
    realtime.sendEvent({ type: 'response.create' });
  }
}

async function sendCoach() {
  const text = coachDraft.value.trim();
  if (!text) return;
  coachSaving.value = true;
  try {
    const data = await conferenceService.sendCoach(sessionId.value, text);
    coachDraft.value = '';
    applyLive(data);
    // Локальный apply только у владельца Realtime; иначе команда уйдёт primary через poll
    if (canUseAgentRealtime.value && realtime?.connected) {
      realtime.applyCoach(text);
    }
    ElMessage.success(t('contacts.conference.live.coachSaved'));
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.coachError'));
  } finally {
    coachSaving.value = false;
  }
}

function stopLocalMedia() {
  cameraOn.value = false;
  micOn.value = false;
  screenOn.value = false;
  sharedMicStream?.getTracks?.().forEach((track) => track.stop());
  sharedMicStream = null;
}

function getInterpretationController() {
  if (!interpretation) {
    interpretation = createConferenceInterpretationController({
      onStatus: (s) => {
        interpretStatus.value = s;
        if (s === 'connected') {
          interpretReconnectAttempts = 0;
          lastInterpretErrorMsg = '';
          return;
        }
        if (
          s === 'disconnected'
          && interpretationRunning.value
          && interpretationLocallyEnabled
          && livekitStatus.value === 'connected'
          && liveViewActive
          && !interpretationToggling.value
        ) {
          if (interpretReconnectTimer) clearTimeout(interpretReconnectTimer);
          interpretReconnectTimer = setTimeout(async () => {
            interpretReconnectTimer = null;
            if (!interpretationRunning.value || !liveViewActive) return;
            interpretReconnectAttempts += 1;
            try {
              await syncInterpretationRuntime();
              if (interpretation?.connected) {
                interpretReconnectAttempts = 0;
                lastInterpretErrorMsg = '';
                return;
              }
            } catch {
              /* ниже — тост только после серии неудач */
            }
            if (interpretReconnectAttempts >= INTERPRET_RECONNECT_MAX) {
              ElMessage.error(
                lastInterpretErrorMsg || t('contacts.conference.live.interpretError')
              );
              interpretReconnectAttempts = 0;
            }
          }, 1000);
        }
      },
      onError: (err) => {
        lastInterpretErrorMsg =
          err?.message || t('contacts.conference.live.interpretError');
        const willAutoReconnect =
          interpretationRunning.value
          && interpretationLocallyEnabled
          && livekitStatus.value === 'connected'
          && liveViewActive
          && !interpretationToggling.value;
        // Краткий обрыв + автопереподключение — без красного тоста.
        if (!willAutoReconnect) {
          ElMessage.error(lastInterpretErrorMsg);
        }
      },
      onSessionEnded: () => {
        handleRemoteEnded();
      },
      onStopped: () => {
        interpretationLocallyEnabled = false;
        interpretationRunning.value = false;
        livekit?.setRemoteAudioMuted(false);
      },
      onInterpretLine: (line) => {
        lastInterpretLine.value = line;
        transcriptItems.value.push({
          _key: `${Date.now()}-${Math.random()}`,
          role: line.role,
          text: line.original,
          text_translated: line.translated || null
        });
      },
      onPlaybackChange: (playing) => {
        interpretationPlaybackActive = Boolean(playing);
        syncModelInputGates();
      }
    });
  }
  return interpretation;
}

async function ensureInterpretation(existingStream = null, { allowCapture = false } = {}) {
  if (
    !canUseInterpretation.value
    || !interpretationRunning.value
    || !interpretationLocallyEnabled
  ) {
    return false;
  }
  const id = resolveConferenceId();
  if (!id) return false;
  getInterpretationController();
  if (interpretation.connected) {
    existingStream?.getTracks?.().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    return true;
  }
  if (!interpretation.connected) {
    const stream = existingStream
      || cloneAudioStream(await ensureSharedMic({ allowCapture }));
    if (!stream) return false;
    const sess = await conferenceService.createInterpretationSession(id);
    await interpretation.preparePlayback();
    await interpretation.connect(id, sess, stream);
  }
  return interpretation.connected;
}

async function syncInterpretationRuntime({ allowCapture = false } = {}) {
  if (interpretationSyncPromise) return interpretationSyncPromise;
  interpretationSyncPromise = (async () => {
    if (!interpretationRunning.value) {
      interpretationLocallyEnabled = false;
      interpretation?.disconnect();
      livekit?.setRemoteAudioMuted(false);
      return;
    }
    if (
      !interpretationLocallyEnabled
      || livekitStatus.value !== 'connected'
      || !canUseInterpretation.value
    ) {
      livekit?.setRemoteAudioMuted(false);
      return;
    }
    const connected = await ensureInterpretation(null, { allowCapture });
    if (!connected) {
      livekit?.setRemoteAudioMuted(false);
      return;
    }
    livekit?.setRemoteAudioMuted(true);
    if (micOn.value && livekit?.connected) {
      await livekit?.setMicrophoneEnabled(false);
      micOn.value = false;
    }
  })();
  try {
    await interpretationSyncPromise;
  } finally {
    interpretationSyncPromise = null;
    if (!interpretationRunning.value && interpretation?.connected) {
      interpretation.disconnect();
      livekit?.setRemoteAudioMuted(false);
    }
  }
}

async function toggleInterpretation() {
  const id = resolveConferenceId();
  if (!id || interpretationToggling.value) return;
  if (livekitStatus.value !== 'connected') {
    ElMessage.warning(t('contacts.conference.live.interpretJoinRoomFirst'));
    return;
  }
  interpretationToggling.value = true;
  try {
    // Разблокируем звук непосредственно внутри жеста пользователя.
    // После сетевого await Brave/Samsung может уже запретить запуск AudioContext.
    if (!interpretationRunning.value || !interpretation?.connected) {
      await getInterpretationController().preparePlayback();
    }
    if (interpretationRunning.value && !interpretation?.connected) {
      interpretationLocallyEnabled = true;
      await syncInterpretationRuntime({ allowCapture: true });
      if (!interpretation?.connected) {
        throw new Error(t('contacts.conference.live.interpretError'));
      }
      ElMessage.success(t('contacts.conference.live.interpretStarted'));
      return;
    }

    const stopping = interpretationRunning.value;
    if (!stopping) interpretationLocallyEnabled = true;
    const data = stopping
      ? await conferenceService.stopInterpretation(id)
      : await conferenceService.startInterpretation(id);
    if (stopping) interpretationLocallyEnabled = false;
    applyLive(data);
    await syncInterpretationRuntime({ allowCapture: !stopping });
    ElMessage.success(
      interpretationRunning.value
        ? t('contacts.conference.live.interpretStarted')
        : t('contacts.conference.live.interpretStopped')
    );
  } catch (e) {
    ElMessage.error(
      e?.response?.data?.error || e?.message || t('contacts.conference.live.interpretError')
    );
  } finally {
    interpretationToggling.value = false;
  }
}

async function ensureLivekit() {
  if (!livekit) {
    livekit = createConferenceLivekitController({
      onStatus: (s) => {
        livekitStatus.value = s;
        if (s === 'disconnected') {
          hasRemoteVideo.value = false;
          stopLocalMedia();
        }
      },
      onRemoteVideo: (present) => {
        hasRemoteVideo.value = Boolean(present);
      },
      onError: (err) => {
        ElMessage.error(err?.message || t('contacts.conference.live.videoLivekitError'));
      },
      remoteContainerEl: () => remoteVideoMount.value,
      localContainerEl: () => localVideoMount.value
    });
  }
  if (!livekit.connected) {
    await livekit.connect(sessionId.value);
  }
  livekit.setRemoteAudioMuted(
    interpretationRunning.value && Boolean(interpretation?.connected)
  );
}

function cameraErrorMessage(e) {
  const name = String(e?.name || e?.reason || e?.code || '');
  if (/NotAllowed|PermissionDenied/i.test(name)) {
    return t('contacts.conference.live.videoCameraDenied');
  }
  if (/NotReadable|TrackStart|DeviceInUse/i.test(name)) {
    return t('contacts.conference.live.videoCameraBusy');
  }
  if (/NotFound|DevicesNotFound/i.test(name)) {
    return t('contacts.conference.live.videoCameraMissing');
  }
  return e?.response?.data?.error || e?.message || t('contacts.conference.live.videoCameraError');
}

/**
 * Отдельной кнопки входа нет: в комнату подключает первое включение микрофона, камеры или экрана.
 * Ошибка подключения помечена roomError — её текст показываем как есть.
 */
async function ensureRoom() {
  if (livekit?.connected) return;
  livekitConnecting.value = true;
  try {
    await ensureLivekit();
  } catch (e) {
    const raw = e?.response?.data?.error || e?.message || '';
    const isPc =
      /could not establish pc connection|pc connection|ice connection|peerconnection/i.test(
        String(raw)
      );
    const error = new Error(
      isPc
        ? t('contacts.conference.live.videoLivekitPcError')
        : raw || t('contacts.conference.live.videoLivekitError')
    );
    error.roomError = true;
    throw error;
  } finally {
    livekitConnecting.value = false;
  }
  ElMessage.success(t('contacts.conference.live.videoRoomReady'));
  try {
    if (canUseAgentRealtime.value && agentEnabled.value) {
      await getRealtimeController().preparePlayback();
    }
    if (canUseInterpretation.value) {
      await getInterpretationController().preparePlayback();
    }
    if (interpretationRunning.value) {
      await syncInterpretationRuntime();
    }
  } catch {
    /* звук агента и перевода включается и их собственными кнопками */
  }
}

/** Камеру берём в этом же клике, до сети — иначе телефон блокирует доступ. */
async function enableCameraFromGesture() {
  const captured = await captureConferenceCameraTrack();
  attachCapturedPreview(captured, localVideoMount.value);
  cameraOn.value = true;
  try {
    if (screenOn.value && livekit?.connected) {
      await livekit.setScreenEnabled(false);
      screenOn.value = false;
    }
    await ensureRoom();
    const media = captured?.mediaStreamTrack;
    if (!media || media.readyState !== 'live') {
      throw new Error(t('contacts.conference.live.videoCameraError'));
    }
    await livekit.setCameraEnabled(true, captured);
  } catch (e) {
    cameraOn.value = false;
    try {
      captured.stop();
    } catch {
      /* ignore */
    }
    throw e;
  }
}

/** Микрофон берём в этом же клике, до подключения к комнате, — иначе телефон блокирует доступ. */
async function toggleMic() {
  mediaBusy.value = true;
  let track = null;
  try {
    if (micOn.value) {
      if (livekit?.connected) await livekit.setMicrophoneEnabled(false);
      micOn.value = false;
      return;
    }
    const stream = await ensureSharedMic({ allowCapture: true });
    track = stream?.getAudioTracks()[0]?.clone() || null;
    if (!track) throw new Error(t('contacts.conference.live.videoMicError'));
    await ensureRoom();
    await livekit.publishMicrophoneTrack(track);
    track = null;
    micOn.value = true;
  } catch (e) {
    track?.stop();
    ElMessage.error(
      e?.roomError
        ? e.message
        : e?.response?.data?.error || t('contacts.conference.live.videoMicError')
    );
  } finally {
    mediaBusy.value = false;
  }
}

async function toggleCamera() {
  mediaBusy.value = true;
  try {
    if (!cameraOn.value) {
      await enableCameraFromGesture();
      return;
    }
    if (livekit?.connected) await livekit.setCameraEnabled(false);
    cameraOn.value = false;
  } catch (e) {
    ElMessage.error(cameraErrorMessage(e));
  } finally {
    mediaBusy.value = false;
  }
}

async function toggleScreen() {
  mediaBusy.value = true;
  try {
    if (screenOn.value) {
      if (livekit?.connected) await livekit.setScreenEnabled(false);
      screenOn.value = false;
      return;
    }
    await ensureRoom();
    if (cameraOn.value) {
      await livekit.setCameraEnabled(false);
      cameraOn.value = false;
    }
    await livekit.setScreenEnabled(true);
    screenOn.value = true;
  } catch (e) {
    if (e?.name !== 'NotAllowedError') {
      ElMessage.error(
        e?.roomError
          ? e.message
          : e?.response?.data?.error || t('contacts.conference.live.videoScreenError')
      );
    }
  } finally {
    mediaBusy.value = false;
  }
}

function syncFullscreenState() {
  const el = videoPanelRef.value;
  videoFullscreen.value = Boolean(el && document.fullscreenElement === el);
}

async function exitVideoFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    /* ignore */
  }
  videoFullscreen.value = false;
}

/** Чат — боковая панель поверх stage, fullscreen не сворачиваем. */
async function toggleVideoFullscreen() {
  const el = videoPanelRef.value;
  if (!el) return;
  try {
    if (document.fullscreenElement === el || videoFullscreen.value) {
      await exitVideoFullscreen();
      return;
    }
    if (el.requestFullscreen) {
      await el.requestFullscreen();
    } else {
      ElMessage.warning(t('contacts.conference.live.videoFullscreenUnsupported'));
    }
  } catch (e) {
    ElMessage.warning(e?.message || t('contacts.conference.live.videoFullscreenUnsupported'));
  } finally {
    syncFullscreenState();
  }
}

function getSpeechRecognition() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = session.value?.host_language || 'ru-RU';
  if (rec.lang.length === 2) {
    rec.lang = rec.lang === 'en' ? 'en-US' : `${rec.lang}-${rec.lang.toUpperCase()}`;
  }
  rec.interimResults = false;
  rec.continuous = false;
  return rec;
}

function startPtt() {
  if (pttListening.value) return;
  recognition = getSpeechRecognition();
  if (!recognition) {
    ElMessage.warning(t('contacts.conference.live.pttUnsupported'));
    return;
  }
  pttListening.value = true;
  recognition.onresult = async (event) => {
    const text = Array.from(event.results)
      .map((r) => r[0]?.transcript || '')
      .join(' ')
      .trim();
    if (!text) return;
    coachDraft.value = [coachDraft.value, text].filter(Boolean).join(' ').trim();
    // Hold UX: после распознавания сразу отправляем coach
    if (coachDraft.value.trim()) {
      await sendCoach();
    }
  };
  recognition.onerror = () => {
    pttListening.value = false;
  };
  recognition.onend = () => {
    pttListening.value = false;
  };
  try {
    recognition.start();
  } catch {
    pttListening.value = false;
  }
}

function stopPtt() {
  if (!pttListening.value) return;
  try {
    recognition?.stop();
  } catch {
    /* ignore */
  }
  pttListening.value = false;
}

/**
 * Host шлёт команду primary (владелец Realtime).
 * Локальный Realtime у host — только ?solo=1 (тест в одном браузере).
 */
async function startAgent({ silent = false } = {}) {
  agentStarting.value = true;
  try {
    const data = await conferenceService.startAgent(sessionId.value);
    if (!liveViewActive) return;
    applyLive(data);
    if (canUseAgentRealtime.value) {
      await ensureRealtime(null, { allowCapture: true });
      if (!liveViewActive) {
        realtime?.disconnect();
        return;
      }
      realtime.startPresentation();
      if (!silent) ElMessage.success(t('contacts.conference.live.agentStarted'));
    } else if (!silent) {
      ElMessage.success(t('contacts.conference.live.agentSignaled'));
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.agentStartError'));
  } finally {
    agentStarting.value = false;
  }
}

async function toggleMute() {
  muteSaving.value = true;
  const next = !agentMuted.value;
  try {
    const data = await conferenceService.muteAgent(sessionId.value, next);
    applyLive(data);
    if (canUseAgentRealtime.value) {
      realtime?.setMuted(next);
    }
    ElMessage.success(
      next ? t('contacts.conference.live.muted') : t('contacts.conference.live.unmuted')
    );
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.muteError'));
  } finally {
    muteSaving.value = false;
  }
}

async function confirmCallNotify() {
  const id = resolveConferenceId();
  if (!id || !isConferenceHost.value) {
    ElMessage.warning(t('contacts.conference.live.confirmCallError'));
    return;
  }
  if (confirmNotifying.value) return;
  confirmNotifying.value = true;
  try {
    const data = await conferenceService.confirmNotify(id);
    const n = Number(data.notified) || 0;
    if (n > 0) {
      ElMessage.success(t('contacts.conference.live.confirmCallSent', { count: n }));
    } else {
      ElMessage.warning(t('contacts.conference.live.confirmCallNone'));
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.confirmCallError'));
  } finally {
    confirmNotifying.value = false;
  }
}

async function endConference() {
  const id = resolveConferenceId();
  const nav = {
    routeName: route.name,
    contactId: route.params.id,
    sessionId: id || sessionId.value,
    hostId: hostId.value
  };
  if (!id) {
    ElMessage.warning(t('contacts.conference.live.endError'));
    await exitVideoFullscreen();
    goBack(nav);
    return;
  }
  if (ending.value) return;
  ending.value = true;
  try {
    // Сначала снимаем fullscreen — иначе fixed-оверлей/FS блокирует вкладки
    await exitVideoFullscreen();
    const data = await conferenceService.endSession(id);
    stopLocalMedia();
    livekit?.disconnect();
    realtime?.disconnect();
    interpretation?.disconnect();
    try {
      const a = data.analytics;
      if (a?.duration_sec != null) {
        ElMessage.success(
          t('contacts.conference.live.endedWithStats', {
            min: Math.round(a.duration_sec / 60),
            messages: (a.transcript_by_role?.host || 0) + (a.transcript_by_role?.participant || 0),
            coach: a.coach_rules || 0
          })
        );
      } else {
        ElMessage.success(t('contacts.conference.live.ended'));
      }
    } catch {
      /* toast не должен блокировать уход со страницы */
    }
    goBack(nav);
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.conference.live.endError'));
  } finally {
    ending.value = false;
  }
}

function goBack(nav = {}) {
  const name = nav.routeName || route.name;
  const sid = nav.sessionId != null ? nav.sessionId : sessionId.value;
  const contactId = nav.contactId != null ? nav.contactId : route.params.id;

  if (name === 'hub-conference-live') {
    if (sid) {
      router.push({ name: 'hub-conference', params: { sessionId: String(sid) } });
    } else {
      router.push({ name: 'personal-calls' });
    }
    return;
  }
  if (name === 'conference-participant-live') {
    // Своя карточка /contacts/:me/conference (не admin-chat host и не чужой контакт)
    const me = userId.value;
    if (me != null && me !== '') {
      router.push({ name: 'contact-conference', params: { id: String(me) } });
      return;
    }
    const cid = session.value?.contact_user_id;
    if (cid != null && cid !== '') {
      router.push({ name: 'contact-conference', params: { id: String(cid) } });
      return;
    }
    router.push({ name: 'contacts-list' });
    return;
  }
  if (contactId != null && contactId !== '') {
    router.push({ name: 'contact-conference', params: { id: contactId } });
    return;
  }
  router.push({ name: 'contacts-list' });
}

async function leaveRoom() {
  const nav = {
    routeName: route.name,
    contactId: route.params.id,
    sessionId: resolveConferenceId() || sessionId.value,
    hostId: hostId.value
  };
  await exitVideoFullscreen();
  stopLocalMedia();
  livekit?.disconnect();
  realtime?.disconnect();
  interpretation?.disconnect();
  goBack(nav);
}

async function forceLeaveRoom() {
  await exitVideoFullscreen();
  stopLocalMedia();
  livekit?.disconnect();
  realtime?.disconnect();
  interpretation?.disconnect();
}

async function handleAuthRevoked(payload = {}) {
  if (payload?.userId && userId.value && Number(payload.userId) !== Number(userId.value)) return;
  if (!liveViewActive) return;
  liveViewActive = false;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  await forceLeaveRoom();
  ElMessage.warning(t('contacts.conference.live.authRevoked'));
  router.replace({ name: 'home' });
}

async function handleRemoteEnded() {
  if (remoteEndedHandled || ending.value || !liveViewActive) return;
  remoteEndedHandled = true;
  ElMessage.info(t('contacts.conference.live.endedRemote'));
  await leaveRoom();
}

function goAgent() {
  exitVideoFullscreen().finally(() => {
    const sid = String(sessionId.value || resolveConferenceId() || '').trim();
    router.push({
      name: 'ai-conference-agent-settings',
      query: sid ? { from: sid } : {},
    });
  });
}

onMounted(async () => {
  liveViewActive = true;
  registerPageCloseHandler?.(leaveRoom);
  if (userId.value) websocketService.connect(userId.value);
  websocketService.on('auth-revoked', handleAuthRevoked);
  document.addEventListener('fullscreenchange', syncFullscreenState);
  if (typeof window !== 'undefined' && window.matchMedia) {
    narrowMediaQuery = window.matchMedia('(max-width: 768px)');
    syncNarrowLive();
    if (narrowMediaQuery.addEventListener) {
      narrowMediaQuery.addEventListener('change', syncNarrowLive);
    } else if (narrowMediaQuery.addListener) {
      narrowMediaQuery.addListener(syncNarrowLive);
    }
  }
  await load();
  if (!liveViewActive) return;
  pollTimer = setInterval(pollLive, 3000);
  // Камера, микрофон, перевод и презентация запускаются только кнопками.
});

onBeforeUnmount(() => {
  liveViewActive = false;
  websocketService.off('auth-revoked', handleAuthRevoked);
  if (dockResizeCleanup) dockResizeCleanup();
  if (narrowMediaQuery) {
    if (narrowMediaQuery.removeEventListener) {
      narrowMediaQuery.removeEventListener('change', syncNarrowLive);
    } else if (narrowMediaQuery.removeListener) {
      narrowMediaQuery.removeListener(syncNarrowLive);
    }
    narrowMediaQuery = null;
  }
  if (interpretReconnectTimer) {
    clearTimeout(interpretReconnectTimer);
    interpretReconnectTimer = null;
  }
  unregisterPageCloseHandler?.();
  document.removeEventListener('fullscreenchange', syncFullscreenState);
  if (document.fullscreenElement && videoPanelRef.value
    && document.fullscreenElement === videoPanelRef.value) {
    document.exitFullscreen?.().catch(() => {});
  }
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  stopPtt();
  stopLocalMedia();
  livekit?.disconnect();
  realtime?.disconnect();
  interpretation?.disconnect();
});
</script>

<style scoped>
.conference-live.page-with-close {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  /* Шапка ~64px — видео занимает оставшуюся высоту экрана */
  min-height: calc(100dvh - 72px);
}

.live-meta h2 {
  margin: 0 0 8px;
}

.live-layout {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
  flex: 1;
  min-height: 0;
  margin-top: 8px;
}

.live-panel {
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  padding: 12px 14px;
  background: var(--color-white);
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}

.live-panel h3 {
  margin: 0;
  font-size: 1rem;
}

.video-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
  flex: 0 0 auto;
}

.video-panel {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: min(70vh, 640px);
  position: relative;
  z-index: 1;
  overflow: hidden;
}

.video-stage-wrap {
  position: relative;
  flex: 1 1 auto;
  min-height: 280px;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  gap: 0;
}

.video-stage-center {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.video-stage-main {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.live-dock {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  min-width: 0;
  box-sizing: border-box;
}

.live-splitter {
  flex: 0 0 8px;
  width: 8px;
  margin: 0 2px;
  border-radius: 999px;
  background: transparent;
  cursor: col-resize;
  touch-action: none;
  position: relative;
  align-self: stretch;
}

.live-splitter::after {
  content: '';
  position: absolute;
  top: 12%;
  bottom: 12%;
  left: 50%;
  width: 3px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.55);
}

.live-splitter:hover::after,
.live-splitter:active::after {
  background: var(--color-primary, #409eff);
}

.live-side-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 0;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--color-border, #d1d5db);
  background: var(--color-white, #fff);
  overflow: hidden;
}

.live-side-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  flex: 0 0 auto;
}

.live-side-panel__head h3 {
  margin: 0;
  font-size: 0.95rem;
  color: var(--color-primary, #1f2a37);
}

.live-side-panel__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.06);
  color: #374151;
  cursor: pointer;
}

.live-side-panel__compose {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin: 0 0 8px;
  flex: 0 0 auto;
}

.live-side-panel__compose .el-input {
  flex: 1 1 140px;
  min-width: 120px;
}

.live-side-panel__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.live-side-panel .coach-hint {
  margin: 0 0 8px;
}

.live-side-panel .coach-actions {
  margin-top: 8px;
}

.live-side-panel .coach-list {
  margin: 8px 0 0;
  overflow: auto;
}

.video-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  border-radius: 6px;
  overflow: hidden;
  background: #1a1f2b;
}

.video-stage-split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding: 8px;
  height: 100%;
  min-height: 0;
}

.video-controls-bar {
  position: relative;
  z-index: 5;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: 14px;
  background: rgba(12, 14, 20, 0.88);
  backdrop-filter: blur(8px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  -webkit-overflow-scrolling: touch;
  flex: 0 0 auto;
}

.video-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}

.video-icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.22);
}

.video-icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.video-icon-btn--chat {
  position: relative;
}

.chat-unread-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #ef4444;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
  pointer-events: none;
}

.video-icon-btn.is-on {
  background: var(--color-primary, #409eff);
  color: #fff;
}

.video-icon-btn.is-muted {
  background: rgba(255, 255, 255, 0.08);
  color: #f3a6a6;
}

.video-icon-btn.is-warn {
  background: #e6a23c;
  color: #fff;
}

.video-icon-btn.is-danger {
  background: #c0392b;
  color: #fff;
}

.video-icon-btn.is-busy {
  opacity: 0.7;
}

.video-lang-select--overlay {
  width: 118px;
  flex: 0 0 auto;
}

.video-lang-select--overlay :deep(.el-select__wrapper) {
  min-height: 36px;
  background: rgba(255, 255, 255, 0.12);
  box-shadow: none;
  border: 1px solid rgba(255, 255, 255, 0.18);
}

.video-lang-select--overlay :deep(.el-select__selected-item),
.video-lang-select--overlay :deep(.el-select__placeholder),
.video-lang-select--overlay :deep(.el-select__caret) {
  color: #fff;
}

.video-tile {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.video-tile-label {
  flex: 0 0 auto;
  font-size: 0.75rem;
  color: #c0c4cc;
  margin-bottom: 4px;
}

.video-mount-wrap {
  position: relative;
  flex: 1 1 auto;
  min-height: 160px;
  height: auto;
  border-radius: 6px;
  overflow: hidden;
  background: #111;
}

.video-mount {
  width: 100%;
  height: 100%;
  min-height: 160px;
  background: #111;
  position: relative;
  z-index: 1;
}

.video-mount-wrap > .video-placeholder {
  position: absolute;
  inset: 0;
  z-index: 2;
  min-height: 0;
  pointer-events: none;
}

.video-mount :deep(video) {
  width: 100%;
  height: 100%;
  min-height: 160px;
  max-height: none;
  object-fit: contain;
  display: block;
  background: #000;
}

/* Native Fullscreen: только :fullscreen. Класс .is-fullscreen — для UI-флагов,
   без height:100dvh (иначе после выхода из FS панель остаётся гигантской и кнопки «пропадают»). */
.video-panel:fullscreen {
  margin: 0;
  border: none;
  border-radius: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 100%;
  height: 100%;
  height: 100vh;
  height: 100dvh;
  max-height: 100dvh;
  padding: 12px 14px;
  overflow: auto;
  background: #0b0d12;
  color: #fff;
}

.video-panel:fullscreen .video-stage-split {
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  grid-template-rows: 1fr;
}

.video-panel:fullscreen .video-mount-wrap {
  min-height: 0;
  height: 100%;
}

.video-panel:fullscreen .video-mount {
  min-height: 0;
  height: 100%;
}

.video-panel:fullscreen .video-mount :deep(video) {
  min-height: 0;
  height: 100%;
  object-fit: contain;
}

.video-panel:fullscreen .video-hint {
  color: #c0c4cc;
}

.video-placeholder {
  min-height: 180px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(145deg, #1a1f2b, #2c3344);
  color: #c0c4cc;
  text-align: center;
  padding: 16px;
}

.video-placeholder.small {
  min-height: 100%;
  font-size: 0.85rem;
}

.video-hint {
  margin: 8px 0 0;
  font-size: var(--font-size-xs);
  color: var(--color-warning);
  flex: 0 0 auto;
  position: relative;
  z-index: 2;
  line-height: 1.35;
}

.interpret-caption {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: var(--font-size-sm);
  line-height: 1.35;
}

.interpret-caption--overlay {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 4;
  margin: 0;
  pointer-events: none;
}

.video-panel:fullscreen .video-controls-bar {
  background: rgba(12, 14, 20, 0.92);
}

.interpret-caption-label {
  display: block;
  margin-bottom: 2px;
  font-size: var(--font-size-xs);
  opacity: 0.75;
}

@media (max-width: 768px) {
  .conference-live.page-with-close {
    min-height: calc(100dvh - 56px);
  }

  .live-meta {
    display: none;
  }

  .live-layout {
    margin-top: 0;
  }

  .video-panel {
    min-height: calc(100dvh - 120px);
    padding: 8px;
    border-radius: 0;
    border-left: none;
    border-right: none;
  }

  .video-panel-head {
    display: none;
  }

  .video-hint {
    display: none;
  }

  .video-stage-wrap {
    flex-direction: row;
    min-height: 0;
  }

  .video-stage-split {
    grid-template-columns: 1fr;
    gap: 6px;
    padding: 6px;
  }

  .video-stage-center,
  .video-stage-main {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
  }

  .video-controls-bar {
    flex-wrap: wrap;
    justify-content: center;
    overflow-x: hidden;
    gap: 8px;
    padding: 10px 8px calc(10px + env(safe-area-inset-bottom, 0px));
    border-radius: 16px;
  }

  .video-icon-btn {
    width: 44px;
    height: 44px;
  }

  .video-lang-select--overlay {
    width: min(160px, 42vw);
  }

  .live-splitter {
    display: none;
  }

  .live-dock {
    position: fixed;
    inset: 0;
    z-index: 60;
    width: 100% !important;
    max-width: none !important;
    max-height: none !important;
    flex: none !important;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 12px calc(12px + env(safe-area-inset-bottom, 0px));
    background: var(--color-white, #fff);
    box-sizing: border-box;
  }

  .live-dock .live-side-panel {
    flex: 1 1 auto;
    height: 100%;
    border-radius: 12px;
  }
}

.live-side-panel__body.chat-log,
.live-side-panel__body.transcript-log {
  min-height: 0;
  max-height: none;
  margin-bottom: 0;
}

.chat-line,
.transcript-line {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 0.9rem;
}

.chat-texts {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chat-original {
  font-size: var(--font-size-xs);
  color: var(--color-text-light);
}

.chat-role {
  font-weight: 600;
  color: var(--color-grey);
  flex-shrink: 0;
}

.chat-compose,
.coach-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.coach-hint {
  margin: 0 0 8px;
  color: var(--color-text-light);
  font-size: var(--font-size-xs);
}

.coach-list {
  margin: 10px 0 0;
  padding-left: 18px;
}

/* TZ package C: bp normalized */
</style>

<style>
body.conference-dock-resizing {
  cursor: col-resize !important;
  user-select: none !important;
}
body.conference-dock-resizing * {
  cursor: col-resize !important;
  user-select: none !important;
}
</style>
