<template>
  <section class="staff-call">
    <div class="staff-call__stage">
      <p class="staff-call__status" role="status">{{ statusLabel }}</p>
      <p v-if="phase === 'queued' && position" class="staff-call__sub">
        {{ $t('inboundCalls.caller.position', { n: position }) }}
      </p>
      <p v-if="phase === 'live' || phase === 'reconnecting'" class="staff-call__timer">{{ formatTime(elapsed) }}</p>
      <p v-if="phase === 'live' || phase === 'reconnecting'" class="staff-call__rec">
        <span class="staff-call__rec-dot" aria-hidden="true" />
        {{ $t('inboundCalls.caller.recordingNotice') }}
      </p>
      <p v-if="phase === 'no_mic'" class="staff-call__hint">{{ micHint }}</p>
      <p v-if="phase === 'no_answer'" class="staff-call__hint">{{ $t('inboundCalls.caller.noAnswerText') }}</p>
      <p v-if="errorText" class="staff-call__error">{{ errorText }}</p>
    </div>

    <!-- Старт -->
    <div v-if="phase === 'idle'" class="staff-call__controls">
      <p v-if="micPermission === 'denied'" class="staff-call__mic-warn" role="alert">
        <strong>{{ $t('inboundCalls.caller.noMic') }}</strong>
        {{ micHint }}
      </p>
      <p v-else-if="micPermission !== 'granted'" class="staff-call__mic-ask">
        {{ $t('inboundCalls.caller.micAsk') }}
      </p>
      <p class="staff-call__consent">{{ $t('inboundCalls.caller.consent') }}</p>
      <button
        type="button"
        class="staff-call__fab staff-call__fab--start"
        :disabled="busy || !privacyAccepted"
        :aria-label="$t('inboundCalls.caller.call')"
        @click="startCall"
      >
        <svg viewBox="0 0 24 24" class="staff-call__icon" aria-hidden="true">
          <path :d="PHONE_PATH" />
        </svg>
      </button>
      <label class="staff-call__privacy">
        <input
          type="checkbox"
          :checked="privacyAccepted"
          @change="emit('update:privacyAccepted', $event.target.checked)"
        />
        <span>
          {{ $t('auth.consent.prefix') }}
          <a :href="privacyDocsUrl" target="_blank" rel="noopener noreferrer" @click.stop>{{ $t('auth.consent.link') }}</a>
        </span>
      </label>
      <button type="button" class="staff-call__text-link" @click="emit('book-staff')">
        {{ $t('chat.voiceCall.toHuman') }}
      </button>
      <button type="button" class="staff-call__text-link staff-call__text-link--cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </button>
    </div>

    <!-- Ожидание: очередь / кольцо / соединение -->
    <div v-else-if="isWaiting" class="staff-call__controls">
      <p class="staff-call__consent">{{ $t('inboundCalls.caller.consent') }}</p>
      <button
        type="button"
        class="staff-call__fab staff-call__fab--hangup"
        :aria-label="$t('inboundCalls.caller.cancel')"
        @click="cancelCall"
      >
        <svg viewBox="0 0 24 24" class="staff-call__icon staff-call__icon--hangup" aria-hidden="true">
          <path :d="PHONE_PATH" />
        </svg>
      </button>
      <span class="staff-call__caption staff-call__caption--danger">{{ $t('inboundCalls.caller.cancel') }}</span>
    </div>

    <!-- Разговор -->
    <div v-else-if="phase === 'live' || phase === 'reconnecting'" class="staff-call__round-group">
      <button
        type="button"
        class="staff-call__round"
        :class="{ 'is-active': muted }"
        :aria-pressed="muted"
        @click="toggleMute"
      >
        <span class="staff-call__round-face">
          <svg viewBox="0 0 24 24" class="staff-call__icon staff-call__icon--sm" aria-hidden="true">
            <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
            <path d="M19 11a7 7 0 0 1-14 0" />
            <path d="M12 18v4" />
            <path v-if="muted" d="M2 2l20 20" />
          </svg>
        </span>
        <span class="staff-call__round-label">{{ muted ? $t('chat.voiceCall.unmute') : $t('chat.voiceCall.mute') }}</span>
      </button>
      <button type="button" class="staff-call__round staff-call__round--hangup" @click="hangup">
        <span class="staff-call__round-face">
          <svg viewBox="0 0 24 24" class="staff-call__icon staff-call__icon--sm staff-call__icon--hangup" aria-hidden="true">
            <path :d="PHONE_PATH" />
          </svg>
        </span>
        <span class="staff-call__round-label">{{ $t('chat.voiceCall.hangup') }}</span>
      </button>
    </div>

    <!-- Недозвон §2.1 -->
    <div v-else-if="phase === 'no_answer' && !contactOpen" class="staff-call__choices">
      <button type="button" class="staff-call__choice staff-call__choice--primary" @click="talkToAi">
        {{ $t('inboundCalls.caller.talkAi') }}
      </button>
      <button v-if="!contactSent" type="button" class="staff-call__choice" @click="contactOpen = true">
        {{ $t('inboundCalls.caller.leaveContact') }}
      </button>
      <p v-else class="staff-call__ok">{{ $t('inboundCalls.caller.contactSent') }}</p>
      <button type="button" class="staff-call__choice" :disabled="busy" @click="startCall">
        {{ $t('inboundCalls.caller.callAgain') }}
      </button>
    </div>

    <form v-else-if="phase === 'no_answer' && contactOpen" class="staff-call__form" @submit.prevent="sendContact">
      <label class="staff-call__field">
        <span>{{ $t('inboundCalls.caller.phone') }}</span>
        <input v-model.trim="contactPhone" type="tel" inputmode="tel" autocomplete="tel" maxlength="32" required />
      </label>
      <div class="staff-call__form-actions">
        <button type="button" class="staff-call__choice" @click="contactOpen = false">
          {{ $t('inboundCalls.caller.back') }}
        </button>
        <button type="submit" class="staff-call__choice staff-call__choice--primary" :disabled="busy">
          {{ $t('inboundCalls.caller.send') }}
        </button>
      </div>
    </form>

    <!-- Прочие концы -->
    <div v-else class="staff-call__choices">
      <button type="button" class="staff-call__choice staff-call__choice--primary" :disabled="busy" @click="startCall">
        {{ $t('inboundCalls.caller.callAgain') }}
      </button>
      <button type="button" class="staff-call__choice" @click="talkToAi">
        {{ $t('inboundCalls.caller.talkAi') }}
      </button>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthContext } from '@/composables/useAuth';
import wsModule from '@/services/websocketService';
import inboundCallService, {
  captureMicrophone,
  createInboundAudioRoom,
  ensureGuestId,
  micErrorKind,
  micPermissionState,
  micPlatform,
  stopStream
} from '@/services/inboundCallService';

const PHONE_PATH = 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.5-1.1a2 2 0 0 1 2.1-.4c.8.3 1.7.5 2.6.6a2 2 0 0 1 1.7 2z';
const POLL_MS = 2000;
const NO_ANSWER_OUTCOMES = ['missed', 'declined', 'queue_timeout', 'no_lines', 'caller_cancelled'];

const props = defineProps({
  pageId: { type: [Number, String], default: null },
  privacyAccepted: { type: Boolean, default: false },
  privacyDocsUrl: { type: String, default: '' }
});
const emit = defineEmits(['switch-ai', 'busy', 'book-staff', 'cancel', 'update:privacyAccepted']);

const { t } = useI18n();
const { isAuthenticated } = useAuthContext();
const { websocketService } = wsModule;

/** idle | dialing | queued | ringing | connecting | live | reconnecting | no_answer | ended | dropped | rate_limited | no_mic */
const phase = ref('idle');
const outcome = ref(null);
const position = ref(null);
const busy = ref(false);
const errorText = ref('');
const muted = ref(false);
const elapsed = ref(0);
const contactOpen = ref(false);
const contactSent = ref(false);
const contactPhone = ref('');
/** granted | prompt | denied | unknown */
const micPermission = ref('unknown');
/** blocked | inapp | busy | missing */
const micKind = ref('blocked');

let callId = null;
let lastCallId = null;
let micStream = null;
let audioRoom = null;
let pollTimer = null;
let elapsedTimer = null;
let ringCtx = null;
let ringTimer = null;
let joining = false;
let unsubscribeWs = null;

const isWaiting = computed(() => ['dialing', 'queued', 'ringing', 'connecting'].includes(phase.value));
const pulsing = computed(() => isWaiting.value);
const statusLabel = computed(() => {
  switch (phase.value) {
    case 'dialing': return t('inboundCalls.caller.dialing');
    case 'queued': return t('inboundCalls.caller.queued');
    case 'ringing': return t('inboundCalls.caller.ringing');
    case 'connecting': return t('inboundCalls.caller.connecting');
    case 'live': return t('inboundCalls.caller.live');
    case 'reconnecting': return t('inboundCalls.caller.reconnecting');
    case 'no_answer':
      return outcome.value === 'no_lines'
        ? t('inboundCalls.caller.noLinesTitle')
        : t('inboundCalls.caller.noAnswerTitle');
    case 'dropped': return t('inboundCalls.caller.dropped');
    case 'rate_limited': return t('inboundCalls.caller.rateLimited');
    case 'no_mic':
      if (micKind.value === 'busy') return t('inboundCalls.caller.micBusyTitle');
      if (micKind.value === 'missing') return t('inboundCalls.caller.micMissingTitle');
      return t('inboundCalls.caller.noMic');
    case 'ended': return t('inboundCalls.caller.ended');
    default: return '';
  }
});

const micHint = computed(() => {
  const kind = micPermission.value === 'denied' && phase.value === 'idle' ? 'blocked' : micKind.value;
  if (kind === 'busy') return t('inboundCalls.caller.micBusyHint');
  if (kind === 'missing') return t('inboundCalls.caller.micMissingHint');
  const platform = micPlatform();
  if (kind === 'inapp' || platform === 'inapp') return t('inboundCalls.caller.micInAppHint');
  if (platform === 'android') return t('inboundCalls.caller.micAndroidHint');
  if (platform === 'ios') return t('inboundCalls.caller.micIosHint');
  return t('inboundCalls.caller.noMicHint');
});

watch(
  () => isWaiting.value || phase.value === 'live' || phase.value === 'reconnecting',
  (value) => emit('busy', value),
  { immediate: true }
);

function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function authed() {
  return Boolean(isAuthenticated.value);
}

function currentSourceUrl() {
  return window.location.href;
}

function startRingback() {
  stopRingback();
  try {
    ringCtx = ringCtx || new AudioContext();
    ringCtx.resume?.().catch(() => {});
  } catch {
    return;
  }
  const beep = () => {
    if (!ringCtx) return;
    const osc = ringCtx.createOscillator();
    const gain = ringCtx.createGain();
    osc.frequency.value = 425;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(ringCtx.destination);
    osc.start();
    osc.stop(ringCtx.currentTime + 1);
  };
  beep();
  ringTimer = setInterval(beep, 4000);
}

function stopRingback() {
  if (ringTimer) clearInterval(ringTimer);
  ringTimer = null;
}

function closeRingContext() {
  stopRingback();
  try { ringCtx?.close(); } catch { /* ignore */ }
  ringCtx = null;
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    if (!callId) return;
    try {
      applyCall(await inboundCallService.get(callId, { isAuthenticated: authed() }));
    } catch {
      /* следующий тик */
    }
  }, POLL_MS);
}

async function teardownMedia() {
  stopRingback();
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = null;
  const room = audioRoom;
  audioRoom = null;
  await room?.disconnect();
  stopStream(micStream);
  micStream = null;
  muted.value = false;
}

function finish(nextPhase, finalOutcome = null) {
  stopPolling();
  teardownMedia();
  if (callId) lastCallId = callId;
  callId = null;
  outcome.value = finalOutcome;
  phase.value = nextPhase;
}

function applyCall(call) {
  if (!call || (callId && call.id !== callId)) return;
  position.value = call.position || null;
  if (call.status === 'ended') {
    const o = call.outcome;
    if (o === 'rate_limited') finish('rate_limited', o);
    else if (o === 'no_mic') finish('no_mic', o);
    else if (o === 'dropped') finish('dropped', o);
    else if (NO_ANSWER_OUTCOMES.includes(o)) finish('no_answer', o);
    else finish('ended', o);
    return;
  }
  if (call.status === 'live') {
    if (phase.value !== 'live' && phase.value !== 'reconnecting') joinRoom();
    return;
  }
  if (call.status === 'queued') {
    phase.value = 'queued';
    stopRingback();
    return;
  }
  if (call.status === 'ringing') {
    if (phase.value !== 'ringing') startRingback();
    phase.value = 'ringing';
    return;
  }
  phase.value = 'dialing';
}

async function joinRoom() {
  if (joining || !callId) return;
  joining = true;
  phase.value = 'connecting';
  stopRingback();
  const id = callId;
  try {
    const data = await inboundCallService.callerToken(id, { isAuthenticated: authed() });
    if (callId !== id) return;
    audioRoom = createInboundAudioRoom({
      onStatus: (status) => {
        if (callId !== id) return;
        if (status === 'reconnecting') phase.value = 'reconnecting';
        else if (status === 'connected') phase.value = 'live';
        else if (status === 'disconnected') dropCall();
      }
    });
    await audioRoom.connect({ url: data.url, token: data.token, micStream });
    if (callId !== id) return;
    phase.value = 'live';
    elapsed.value = 0;
    if (elapsedTimer) clearInterval(elapsedTimer);
    elapsedTimer = setInterval(() => { elapsed.value += 1; }, 1000);
  } catch (error) {
    errorText.value = error.response?.data?.error || t('inboundCalls.caller.error');
    dropCall();
  } finally {
    joining = false;
  }
}

async function dropCall() {
  const id = callId;
  finish('dropped', 'dropped');
  if (id) {
    inboundCallService.cancel(id, { isAuthenticated: authed(), reason: 'dropped' }).catch(() => {});
  }
}

async function startCall() {
  if (busy.value || !props.privacyAccepted) return;
  busy.value = true;
  errorText.value = '';
  contactOpen.value = false;
  contactSent.value = false;
  outcome.value = null;
  position.value = null;
  try {
    try {
      micStream = await captureMicrophone();
      micPermission.value = 'granted';
    } catch (error) {
      micStream = null;
      micKind.value = micErrorKind(error);
      phase.value = 'no_mic';
      inboundCallService.start({
        pageId: props.pageId,
        sourceUrl: currentSourceUrl(),
        isAuthenticated: authed(),
        noMic: true,
        micError: error?.name || 'unknown'
      })
        .then((call) => { lastCallId = call?.id || lastCallId; })
        .catch(() => {});
      return;
    }
    phase.value = 'dialing';
    if (!authed()) websocketService.ensureConnected({ guestId: ensureGuestId() });
    else websocketService.ensureConnected();
    const call = await inboundCallService.start({ pageId: props.pageId, sourceUrl: currentSourceUrl(), isAuthenticated: authed() });
    callId = call.id;
    applyCall(call);
    if (callId) startPolling();
  } catch (error) {
    await teardownMedia();
    phase.value = 'idle';
    errorText.value = error.response?.data?.error || t('inboundCalls.caller.error');
  } finally {
    busy.value = false;
  }
}

async function cancelCall() {
  const id = callId;
  if (!id) {
    finish('idle');
    return;
  }
  try {
    const call = await inboundCallService.cancel(id, { isAuthenticated: authed() });
    applyCall(call);
    if (callId === id) finish('no_answer', 'caller_cancelled');
  } catch {
    finish('no_answer', 'caller_cancelled');
  }
}

async function hangup() {
  const id = callId;
  finish('ended', 'answered');
  if (id) inboundCallService.cancel(id, { isAuthenticated: authed() }).catch(() => {});
}

async function toggleMute() {
  muted.value = !muted.value;
  await audioRoom?.setMuted(muted.value);
}

async function talkToAi() {
  if (lastCallId) {
    inboundCallService.handoffAi(lastCallId, { isAuthenticated: authed() }).catch(() => {});
  }
  emit('switch-ai');
}

async function sendContact() {
  if (!contactPhone.value) {
    errorText.value = t('inboundCalls.caller.contactRequired');
    return;
  }
  if (!lastCallId) return;
  busy.value = true;
  errorText.value = '';
  try {
    await inboundCallService.leaveContact(lastCallId, {
      phone: contactPhone.value,
      isAuthenticated: authed()
    });
    contactSent.value = true;
    contactOpen.value = false;
  } catch (error) {
    errorText.value = error.response?.data?.error || t('inboundCalls.caller.error');
  } finally {
    busy.value = false;
  }
}

function onWsState(data) {
  if (data?.call) applyCall(data.call);
}

function onBeforeUnload() {
  if (callId) {
    inboundCallService.cancelBeacon(callId, {
      isAuthenticated: authed(),
      reason: phase.value === 'live' || phase.value === 'reconnecting' ? 'dropped' : null
    });
  }
}

onMounted(async () => {
  unsubscribeWs = websocketService.onPersistent('inbound-call-state', onWsState);
  window.addEventListener('beforeunload', onBeforeUnload);
  micPermission.value = await micPermissionState((state) => {
    micPermission.value = state;
    if (state !== 'denied' && phase.value === 'no_mic' && micKind.value === 'blocked') phase.value = 'idle';
  });
});

/** Для свёрнутой плашки VoiceCallModal */
defineExpose({ statusLabel, phase, elapsed });

onBeforeUnmount(() => {
  unsubscribeWs?.();
  window.removeEventListener('beforeunload', onBeforeUnload);
  const id = callId;
  stopPolling();
  teardownMedia();
  closeRingContext();
  callId = null;
  if (id) inboundCallService.cancel(id, { isAuthenticated: authed() }).catch(() => {});
});
</script>

<style scoped>
.staff-call {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-md);
  text-align: center;
}

.staff-call__stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs);
}

.staff-call__avatar {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--theme-primary, #2f6b4f) 12%, white);
  color: var(--theme-primary, #2f6b4f);
  margin-bottom: var(--spacing-xs);
}

.staff-call__avatar svg {
  width: 48px;
  height: 48px;
}

.staff-call__avatar.is-pulsing {
  animation: staff-call-pulse 1.6s ease-in-out infinite;
}

@keyframes staff-call-pulse {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--theme-primary, #2f6b4f) 35%, transparent); }
  50% { box-shadow: 0 0 0 16px transparent; }
}

.staff-call__name {
  margin: 0;
  font-weight: 600;
  font-size: 1.15rem;
  color: var(--color-text);
}

.staff-call__status {
  margin: 0;
  font-size: 1rem;
  color: var(--color-text);
  max-width: 30ch;
}

.staff-call__sub,
.staff-call__hint {
  margin: 0;
  font-size: 0.9rem;
  color: var(--color-text-light, #667);
  max-width: 34ch;
}

.staff-call__timer {
  margin: 0;
  font-variant-numeric: tabular-nums;
  font-size: clamp(1.8rem, 5vw, 2.4rem);
  font-weight: 700;
  color: var(--color-text);
}

.staff-call__rec {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
  color: var(--color-danger);
}

.staff-call__rec-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-danger);
}

.staff-call__error {
  margin: 0;
  color: var(--color-danger);
  max-width: 36ch;
}

.staff-call__ok {
  margin: 0;
  color: var(--theme-primary, #2f6b4f);
}

.staff-call__controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-sm);
}

.staff-call__mic-ask {
  margin: 0;
  font-size: 0.9rem;
  color: var(--color-text);
  max-width: 34ch;
}

.staff-call__mic-warn {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 36ch;
  padding: 10px 12px;
  border-radius: var(--radius-md, 8px);
  background: color-mix(in srgb, var(--color-danger) 8%, white);
  color: var(--color-text);
  font-size: 0.88rem;
  text-align: left;
}

.staff-call__mic-warn strong {
  color: var(--color-danger);
}

.staff-call__consent {
  margin: 0;
  font-size: 0.85rem;
  color: var(--color-text-light, #667);
  max-width: 34ch;
}

.staff-call__privacy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: var(--spacing-sm);
  font-size: 0.85rem;
  line-height: 1.35;
  white-space: nowrap;
  color: var(--color-text);
  cursor: pointer;
}

.staff-call__privacy input {
  flex-shrink: 0;
  margin: 0;
}

.staff-call__privacy a {
  color: var(--color-primary);
  text-decoration: underline;
}

.staff-call__fab {
  width: 80px;
  height: 80px;
  border: 0;
  border-radius: 50%;
  display: grid;
  place-items: center;
  cursor: pointer;
  color: #fff;
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.staff-call__fab:hover:not(:disabled) {
  transform: scale(1.04);
}

.staff-call__fab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.staff-call__fab--start {
  background: #1f9d55;
  box-shadow: 0 12px 28px color-mix(in srgb, #1f9d55 32%, transparent);
}

.staff-call__fab--hangup {
  background: var(--color-danger);
}

.staff-call__icon {
  width: 32px;
  height: 32px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.staff-call__icon--sm {
  width: 26px;
  height: 26px;
}

.staff-call__icon--hangup {
  transform: rotate(135deg);
}

.staff-call__caption {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--color-text);
}

.staff-call__caption--danger {
  color: var(--color-danger);
}

.staff-call__text-link {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--color-text, var(--color-dark));
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.staff-call__text-link:hover {
  color: var(--color-primary);
}

.staff-call__text-link--cancel {
  border: 1px solid color-mix(in srgb, var(--color-danger) 28%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-danger) 10%, white);
  color: var(--color-danger);
  font-weight: 600;
  text-decoration: none;
  margin-top: 36px;
  padding: 8px 18px;
}

.staff-call__text-link--cancel:hover {
  color: var(--color-danger);
  filter: brightness(0.96);
}

.staff-call__round-group {
  display: flex;
  justify-content: center;
  gap: clamp(24px, 8vw, 48px);
}

.staff-call__round {
  appearance: none;
  border: 0;
  background: transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 84px;
  cursor: pointer;
  color: var(--color-text);
  padding: 0;
}

.staff-call__round-face {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-border) 40%, white);
  box-shadow: inset 0 0 0 1px var(--color-border);
}

.staff-call__round.is-active .staff-call__round-face {
  background: color-mix(in srgb, var(--theme-primary, #2f6b4f) 16%, white);
  box-shadow: inset 0 0 0 2px var(--theme-primary, #2f6b4f);
}

.staff-call__round--hangup .staff-call__round-face {
  background: var(--color-danger);
  box-shadow: none;
  color: #fff;
}

.staff-call__round-label {
  font-size: 0.78rem;
  color: var(--color-text-light, #667);
}

.staff-call__round--hangup .staff-call__round-label {
  color: var(--color-danger);
  font-weight: 600;
}

.staff-call__choices,
.staff-call__form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  width: min(320px, 100%);
}

.staff-call__choice {
  appearance: none;
  border: 1px solid var(--color-border);
  background: var(--color-white);
  color: var(--color-text);
  border-radius: 999px;
  padding: 12px 16px;
  font-size: 0.95rem;
  font-weight: 500;
  cursor: pointer;
}

.staff-call__choice:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.staff-call__choice--primary {
  background: var(--theme-primary, #2f6b4f);
  border-color: var(--theme-primary, #2f6b4f);
  color: #fff;
}

.staff-call__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  font-size: 0.85rem;
  color: var(--color-text-light, #667);
}

.staff-call__field input {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md, 8px);
  padding: 10px 12px;
  font-size: 1rem;
  color: var(--color-text);
  background: var(--color-white);
}

.staff-call__form-actions {
  display: flex;
  gap: var(--spacing-sm);
}

.staff-call__form-actions .staff-call__choice {
  flex: 1 1 0;
}
</style>
