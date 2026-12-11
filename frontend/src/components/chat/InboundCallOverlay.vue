<template>
  <Teleport to="body">
    <div v-if="live || currentRinging" class="inbound-phone" role="dialog" aria-modal="true" aria-live="assertive">
      <div class="inbound-phone__card">
        <header class="inbound-phone__head">
          <h3>{{ live ? $t('inboundCalls.editor.live') : $t('inboundCalls.editor.incoming') }}</h3>
          <span v-if="!live && ringing.length > 1" class="inbound-phone__more">
            +{{ ringing.length - 1 }}
          </span>
        </header>

        <section class="inbound-phone__stage">
          <div class="inbound-phone__avatar" :class="{ 'is-pulsing': !live }" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
          </div>
          <p class="inbound-phone__name">{{ callerName((live || currentRinging).caller) }}</p>
          <p v-if="(live || currentRinging).page?.title" class="inbound-phone__meta">
            {{ $t('inboundCalls.editor.fromPage', { title: (live || currentRinging).page.title }) }}
          </p>
          <a
            v-if="(live || currentRinging).page?.source_url"
            class="inbound-phone__source-link"
            :href="(live || currentRinging).page.source_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ $t('inboundCalls.editor.openSource') }}
          </a>

          <template v-if="live">
            <p class="inbound-phone__status">
              {{ livePhase === 'reconnecting' ? $t('inboundCalls.editor.reconnecting')
                : livePhase === 'connecting' ? $t('inboundCalls.editor.connecting')
                  : $t('inboundCalls.editor.live') }}
            </p>
            <p class="inbound-phone__timer">{{ formatTime(elapsed) }}</p>
            <p v-if="recordingState === 'on'" class="inbound-phone__rec">
              <span class="inbound-phone__rec-dot" aria-hidden="true" />{{ $t('inboundCalls.editor.recording') }}
            </p>
            <p v-else-if="recordingState === 'off'" class="inbound-phone__meta">
              {{ $t('inboundCalls.editor.recordingOff') }}
            </p>
          </template>

          <button v-else-if="soundBlocked" type="button" class="inbound-phone__sound" @click="unlockSound">
            {{ $t('inboundCalls.editor.soundBlocked') }}
          </button>
        </section>

        <!-- Разговор: микрофон · завершить -->
        <div v-if="live" class="inbound-phone__round-group">
          <button
            type="button"
            class="inbound-phone__round"
            :class="{ 'is-active': muted }"
            :aria-pressed="muted"
            @click="toggleMute"
          >
            <span class="inbound-phone__round-face">
              <svg viewBox="0 0 24 24" class="inbound-phone__icon" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                <path d="M19 11a7 7 0 0 1-14 0" />
                <path d="M12 18v4" />
                <path v-if="muted" d="M2 2l20 20" />
              </svg>
            </span>
            <span class="inbound-phone__round-label">
              {{ muted ? $t('inboundCalls.editor.unmute') : $t('inboundCalls.editor.mute') }}
            </span>
          </button>
          <button type="button" class="inbound-phone__round inbound-phone__round--decline" @click="hangup()">
            <span class="inbound-phone__round-face">
              <svg viewBox="0 0 24 24" class="inbound-phone__icon inbound-phone__icon--hangup" aria-hidden="true">
                <path :d="PHONE_PATH" />
              </svg>
            </span>
            <span class="inbound-phone__round-label">{{ $t('inboundCalls.editor.hangup') }}</span>
          </button>
        </div>

        <!-- Входящий: отклонить · принять -->
        <div v-else class="inbound-phone__round-group">
          <button
            type="button"
            class="inbound-phone__round inbound-phone__round--decline"
            :disabled="busyId === currentRinging.id"
            @click="decline(currentRinging)"
          >
            <span class="inbound-phone__round-face">
              <svg viewBox="0 0 24 24" class="inbound-phone__icon inbound-phone__icon--hangup" aria-hidden="true">
                <path :d="PHONE_PATH" />
              </svg>
            </span>
            <span class="inbound-phone__round-label">{{ $t('inboundCalls.editor.decline') }}</span>
          </button>
          <button
            type="button"
            class="inbound-phone__round inbound-phone__round--accept"
            :disabled="Boolean(busyId)"
            @click="accept(currentRinging)"
          >
            <span class="inbound-phone__round-face">
              <svg viewBox="0 0 24 24" class="inbound-phone__icon" aria-hidden="true">
                <path :d="PHONE_PATH" />
              </svg>
            </span>
            <span class="inbound-phone__round-label">{{ $t('inboundCalls.editor.accept') }}</span>
          </button>
        </div>
      </div>
    </div>
    <p v-if="notice" class="inbound-notice" role="status">{{ notice }}</p>
  </Teleport>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import wsModule from '@/services/websocketService';
import { getFromStorage, setToStorage } from '@/utils/storage';
import inboundCallService, {
  captureMicrophone,
  createInboundAudioRoom,
  createInboundRecorder,
  stopStream
} from '@/services/inboundCallService';

const POLL_MS = 5000;
const ME_REFRESH_MS = 60 * 1000;

const { t } = useI18n();
const { websocketService } = wsModule;

const inPool = ref(false);
const ringing = ref([]);
const live = ref(null);
const livePhase = ref('connecting');
const recordingState = ref('none');
const muted = ref(false);
const elapsed = ref(0);
const busyId = ref(null);
const notice = ref('');
const soundBlocked = ref(false);

let pollTimer = null;
let meTimer = null;
let elapsedTimer = null;
let noticeTimer = null;
let ringCtx = null;
let ringTimer = null;
let micStream = null;
let audioRoom = null;
let recorder = null;
let ending = null;
const unsubscribers = [];

const PHONE_PATH = 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.5-1.1a2 2 0 0 1 2.1-.4c.8.3 1.7.5 2.6.6a2 2 0 0 1 1.7 2z';

const currentRinging = computed(() => ringing.value[0] || null);

function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function callerName(caller) {
  if (caller?.kind === 'user' && caller.name) return caller.name;
  return t('inboundCalls.editor.guest');
}

function showNotice(text) {
  notice.value = text;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 4000);
}

// --- звук кольца ---

function ensureRingContext() {
  if (!ringCtx) {
    try { ringCtx = new AudioContext(); } catch { ringCtx = null; }
  }
  return ringCtx;
}

function ringOnce() {
  const ctx = ringCtx;
  if (!ctx || ctx.state !== 'running') return;
  [0, 0.45].forEach((offset) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + offset);
    osc.stop(ctx.currentTime + offset + 0.3);
  });
}

async function startRing() {
  if (ringTimer) return;
  const ctx = ensureRingContext();
  if (!ctx) return;
  try { await ctx.resume(); } catch { /* ignore */ }
  soundBlocked.value = ctx.state !== 'running';
  ringOnce();
  ringTimer = setInterval(() => {
    soundBlocked.value = ringCtx?.state !== 'running';
    ringOnce();
  }, 2500);
}

function stopRing() {
  if (ringTimer) clearInterval(ringTimer);
  ringTimer = null;
}

async function unlockSound() {
  const ctx = ensureRingContext();
  try { await ctx?.resume(); } catch { /* ignore */ }
  soundBlocked.value = ctx?.state !== 'running';
  if (!soundBlocked.value) setToStorage('inboundRingSoundOk', 'true');
}

function onFirstGesture() {
  if (ringCtx && ringCtx.state !== 'running') {
    ringCtx.resume().then(() => { soundBlocked.value = ringCtx?.state !== 'running'; }).catch(() => {});
  } else if (!ringCtx && String(getFromStorage('inboundRingSoundOk', '')) === 'true') {
    ensureRingContext()?.resume().catch(() => {});
  }
}

watch(
  () => ringing.value.length > 0 && !live.value,
  (shouldRing) => {
    if (shouldRing) startRing();
    else stopRing();
  }
);

// --- входящие ---

function upsertRinging(card) {
  if (!card?.id || live.value?.id === card.id) return;
  const idx = ringing.value.findIndex((c) => c.id === card.id);
  if (idx === -1) ringing.value = [...ringing.value, card];
  else ringing.value.splice(idx, 1, card);
}

function removeRinging(id) {
  ringing.value = ringing.value.filter((c) => c.id !== id);
}

async function poll() {
  if (!inPool.value) return;
  websocketService.ensureConnected();
  try {
    const data = await inboundCallService.incoming();
    const ids = new Set((data?.ringing || []).map((c) => c.id));
    ringing.value = ringing.value.filter((c) => ids.has(c.id));
    (data?.ringing || []).forEach(upsertRinging);
    if (live.value && livePhase.value !== 'connecting' && data?.live?.id !== live.value.id) {
      finishLive({ notify: false });
    }
  } catch {
    /* следующий тик */
  }
}

function startPolling() {
  stopPolling();
  poll();
  pollTimer = setInterval(poll, POLL_MS);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function refreshMe() {
  try {
    const me = await inboundCallService.me();
    const next = Boolean(me?.editor && me?.in_pool);
    if (next !== inPool.value) {
      inPool.value = next;
      if (next) startPolling();
      else {
        stopPolling();
        ringing.value = [];
      }
    }
  } catch {
    /* ignore */
  }
}

// --- принять / отклонить ---

async function accept(call) {
  if (busyId.value || live.value) return;
  busyId.value = call.id;
  try {
    micStream = await captureMicrophone();
  } catch {
    busyId.value = null;
    showNotice(t('inboundCalls.caller.noMic'));
    return;
  }
  ensureRingContext()?.resume().catch(() => {});
  try {
    const data = await inboundCallService.accept(call.id);
    removeRinging(call.id);
    stopRing();
    live.value = { id: data.id, caller: data.caller || call.caller, page: data.page || call.page };
    livePhase.value = 'connecting';
    elapsed.value = 0;
    await startMedia(data.id, data.recording_allowed !== false);
  } catch (error) {
    stopStream(micStream);
    micStream = null;
    removeRinging(call.id);
    const code = error.response?.data?.code;
    if (code === 'ALREADY_TAKEN') showNotice(t('inboundCalls.editor.taken'));
    else if (code === 'CALL_GONE') showNotice(t('inboundCalls.editor.gone'));
    else if (live.value) await hangup('dropped');
    else showNotice(error.response?.data?.error || t('inboundCalls.editor.error'));
  } finally {
    busyId.value = null;
  }
}

async function decline(call) {
  busyId.value = call.id;
  removeRinging(call.id);
  try {
    await inboundCallService.decline(call.id);
  } catch {
    /* звонок мог уже закончиться */
  } finally {
    busyId.value = null;
  }
}

async function startMedia(callId, recordingAllowed) {
  if (recordingAllowed) {
    recorder = createInboundRecorder({ callId, micStream });
    recordingState.value = recorder.start() ? 'on' : 'none';
    if (recordingState.value === 'none') recorder = null;
  } else {
    recordingState.value = 'off';
    inboundCallService.recordingSkipped(callId).catch(() => {});
  }
  const token = await inboundCallService.editorToken(callId);
  if (live.value?.id !== callId) return;
  audioRoom = createInboundAudioRoom({
    onStatus: (status) => {
      if (live.value?.id !== callId) return;
      if (status === 'reconnecting') livePhase.value = 'reconnecting';
      else if (status === 'connected') livePhase.value = 'live';
      else if (status === 'disconnected') hangup('dropped');
    },
    onRemoteTrack: (track) => recorder?.addRemoteTrack(track)
  });
  await audioRoom.connect({ url: token.url, token: token.token, micStream });
  if (live.value?.id !== callId) return;
  livePhase.value = 'live';
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = setInterval(() => { elapsed.value += 1; }, 1000);
}

async function finishLive({ notify = true, reason = null } = {}) {
  if (ending) return ending;
  const current = live.value;
  ending = (async () => {
    if (elapsedTimer) clearInterval(elapsedTimer);
    elapsedTimer = null;
    const rec = recorder;
    recorder = null;
    const room = audioRoom;
    audioRoom = null;
    await room?.disconnect();
    stopStream(micStream);
    micStream = null;
    muted.value = false;
    live.value = null;
    recordingState.value = 'none';
    if (current && notify) {
      inboundCallService.hangup(current.id, reason).catch(() => {});
    }
    if (rec) await rec.stop().catch(() => {});
    if (current) showNotice(t('inboundCalls.editor.ended'));
  })();
  try {
    await ending;
  } finally {
    ending = null;
  }
}

function hangup(reason = null) {
  return finishLive({ notify: true, reason });
}

async function toggleMute() {
  muted.value = !muted.value;
  await audioRoom?.setMuted(muted.value);
}

// --- WS ---

function onRinging(data) {
  if (!inPool.value || !data?.call) return;
  upsertRinging(data.call);
}

function onTaken(data) {
  if (!data?.id) return;
  if (live.value?.id === data.id) return;
  if (ringing.value.some((c) => c.id === data.id) && busyId.value !== data.id) {
    showNotice(t('inboundCalls.editor.taken'));
  }
  removeRinging(data.id);
}

function onCancelled(data) {
  if (!data?.id) return;
  removeRinging(data.id);
  if (live.value?.id === data.id) finishLive({ notify: false });
}

let meDebounce = null;
function onJournalUpdated() {
  if (meDebounce) return;
  meDebounce = setTimeout(() => {
    meDebounce = null;
    refreshMe();
  }, 2000);
}

function onBeforeUnload() {
  if (live.value) inboundCallService.hangupBeacon(live.value.id, 'dropped');
}

onMounted(() => {
  unsubscribers.push(
    websocketService.onPersistent('inbound-call-ringing', onRinging),
    websocketService.onPersistent('inbound-call-taken', onTaken),
    websocketService.onPersistent('inbound-call-cancelled', onCancelled),
    websocketService.onPersistent('inbound-calls-journal-updated', onJournalUpdated)
  );
  document.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('beforeunload', onBeforeUnload);
  refreshMe();
  meTimer = setInterval(refreshMe, ME_REFRESH_MS);
});

onBeforeUnmount(() => {
  unsubscribers.forEach((off) => off());
  document.removeEventListener('pointerdown', onFirstGesture);
  window.removeEventListener('beforeunload', onBeforeUnload);
  stopPolling();
  stopRing();
  if (meTimer) clearInterval(meTimer);
  if (meDebounce) clearTimeout(meDebounce);
  if (noticeTimer) clearTimeout(noticeTimer);
  if (live.value) hangup('dropped');
  try { ringCtx?.close(); } catch { /* ignore */ }
  ringCtx = null;
});
</script>

<style scoped>
/* Та же «трубка», что у гостя (VoiceCallModal): мобильный — во весь экран, десктоп — телефон по центру */
.inbound-phone {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: stretch;
  justify-content: stretch;
  background: var(--color-white);
}

.inbound-phone__card {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100dvh;
  max-height: 100dvh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  background: var(--color-white);
  padding:
    max(12px, env(safe-area-inset-top))
    max(16px, env(safe-area-inset-right))
    max(24px, env(safe-area-inset-bottom))
    max(16px, env(safe-area-inset-left));
}

@media (min-width: 769px) {
  .inbound-phone {
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--color-dark, #111) 55%, transparent);
  }

  .inbound-phone__card {
    width: min(390px, calc(100vw - 32px));
    height: min(800px, calc(100dvh - 48px));
    min-height: 0;
    max-height: calc(100dvh - 48px);
    border-radius: 44px;
    padding: 18px 22px 32px;
    border: 10px solid #1d1f24;
    box-shadow:
      0 0 0 2px #3a3d44,
      0 30px 80px color-mix(in srgb, #000 45%, transparent);
  }

  .inbound-phone__card::before {
    content: '';
    display: block;
    width: 96px;
    height: 22px;
    margin: -6px auto 8px;
    border-radius: 0 0 14px 14px;
    background: #1d1f24;
    flex: 0 0 auto;
  }
}

.inbound-phone__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex: 0 0 auto;
}

.inbound-phone__head h3 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--color-text, var(--color-dark));
}

.inbound-phone__more {
  font-size: 0.85rem;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, #1f9d55 15%, white);
  color: #1f7a45;
}

.inbound-phone__stage {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: var(--spacing-xs, 6px);
}

.inbound-phone__avatar {
  width: 112px;
  height: 112px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--theme-primary, #2f6b4f) 12%, white);
  color: var(--theme-primary, #2f6b4f);
  margin-bottom: var(--spacing-sm, 8px);
}

.inbound-phone__avatar svg {
  width: 56px;
  height: 56px;
}

.inbound-phone__avatar.is-pulsing {
  animation: inbound-phone-pulse 1.4s ease-in-out infinite;
}

@keyframes inbound-phone-pulse {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, #1f9d55 40%, transparent); }
  50% { box-shadow: 0 0 0 20px transparent; }
}

.inbound-phone__name {
  margin: 0;
  font-size: 1.35rem;
  font-weight: 600;
  color: var(--color-text);
}

.inbound-phone__meta,
.inbound-phone__status {
  margin: 0;
  font-size: 0.9rem;
  color: var(--color-text-light, #667);
  max-width: 32ch;
  overflow-wrap: anywhere;
}

.inbound-phone__source-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 32ch;
  margin-top: 2px;
  padding: 7px 12px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-white);
  color: var(--theme-primary, #2f6b4f);
  font-size: 0.85rem;
  font-weight: 600;
  line-height: 1.2;
  text-decoration: none;
  overflow-wrap: anywhere;
}

.inbound-phone__source-link:hover {
  background: color-mix(in srgb, var(--theme-primary, #2f6b4f) 8%, white);
}

.inbound-phone__timer {
  margin: 0;
  font-variant-numeric: tabular-nums;
  font-size: clamp(1.8rem, 5vw, 2.4rem);
  font-weight: 700;
  color: var(--color-text);
}

.inbound-phone__rec {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
  color: var(--color-danger);
}

.inbound-phone__rec-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-danger);
}

.inbound-phone__sound {
  appearance: none;
  margin-top: var(--spacing-sm, 8px);
  border: 1px dashed var(--color-border);
  background: color-mix(in srgb, #f5a623 12%, white);
  border-radius: 12px;
  padding: 8px 12px;
  font-size: 0.85rem;
  color: var(--color-text);
  cursor: pointer;
}

.inbound-phone__round-group {
  display: flex;
  justify-content: center;
  gap: clamp(40px, 14vw, 72px);
  flex: 0 0 auto;
  padding: var(--spacing-md, 16px) 0 0;
}

.inbound-phone__round {
  appearance: none;
  border: 0;
  background: transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 88px;
  cursor: pointer;
  color: var(--color-text);
  padding: 0;
}

.inbound-phone__round:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.inbound-phone__round-face {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-border) 40%, white);
  box-shadow: inset 0 0 0 1px var(--color-border);
  transition: transform 0.15s ease;
}

.inbound-phone__round:hover:not(:disabled) .inbound-phone__round-face {
  transform: scale(1.05);
}

.inbound-phone__round.is-active .inbound-phone__round-face {
  background: color-mix(in srgb, var(--theme-primary, #2f6b4f) 16%, white);
  box-shadow: inset 0 0 0 2px var(--theme-primary, #2f6b4f);
}

.inbound-phone__round--accept .inbound-phone__round-face {
  background: #1f9d55;
  box-shadow: 0 12px 28px color-mix(in srgb, #1f9d55 32%, transparent);
  color: #fff;
  animation: inbound-phone-shake 1.2s ease-in-out infinite;
}

@keyframes inbound-phone-shake {
  0%, 60%, 100% { transform: rotate(0); }
  10%, 30%, 50% { transform: rotate(-12deg); }
  20%, 40% { transform: rotate(12deg); }
}

.inbound-phone__round--decline .inbound-phone__round-face {
  background: var(--color-danger);
  box-shadow: none;
  color: #fff;
}

.inbound-phone__icon {
  width: 30px;
  height: 30px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.inbound-phone__icon--hangup {
  transform: rotate(135deg);
}

.inbound-phone__round-label {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--color-text-light, #667);
}

.inbound-phone__round--accept .inbound-phone__round-label {
  color: #1f7a45;
}

.inbound-phone__round--decline .inbound-phone__round-label {
  color: var(--color-danger);
}

.inbound-notice {
  position: fixed;
  left: 50%;
  bottom: max(24px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 1310;
  margin: 0;
  background: var(--color-dark, #222);
  color: #fff;
  border-radius: 12px;
  padding: 10px 16px;
  font-size: 0.9rem;
  max-width: calc(100vw - 32px);
}
</style>
