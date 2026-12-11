/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Входящий аудиозвонок гость/пользователь → редактор: API, аудио-комната LiveKit, запись у редактора.
 * SoT: ТЗ/новые/TZ_GUEST_EDITOR_AUDIO_INBOUND.ru.md
 */

import api from '@/api/axios';
import { getFromStorage, setToStorage } from '@/utils/storage';
import { generateUniqueId } from '@/utils/helpers';

export const AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true
};

const RECORDING_UPLOAD_EVERY_MS = 30 * 1000;

export function ensureGuestId() {
  let id = String(getFromStorage('guestId', '') || '');
  if (!/^guest_[a-f0-9]{16,64}$/i.test(id)) {
    id = generateUniqueId();
    setToStorage('guestId', id);
  }
  return id.toLowerCase();
}

function callerBody(isAuthenticated, extra = {}) {
  return isAuthenticated ? { ...extra } : { ...extra, guestId: ensureGuestId() };
}

function callerParams(isAuthenticated) {
  return isAuthenticated ? {} : { guestId: ensureGuestId() };
}

const inboundCallService = {
  // --- звонящий ---
  async start({ pageId = null, sourceUrl = null, isAuthenticated = false, noMic = false, micError = null } = {}) {
    const { data } = await api.post('/inbound-calls', callerBody(isAuthenticated, { pageId, sourceUrl, noMic, micError }));
    return data.data;
  },
  async get(id, { isAuthenticated = false } = {}) {
    const { data } = await api.get(`/inbound-calls/${id}`, { params: callerParams(isAuthenticated) });
    return data.data;
  },
  async cancel(id, { isAuthenticated = false, reason = null } = {}) {
    const { data } = await api.post(`/inbound-calls/${id}/cancel`, callerBody(isAuthenticated, { reason }));
    return data.data;
  },
  cancelBeacon(id, { isAuthenticated = false, reason = 'dropped' } = {}) {
    try {
      const body = JSON.stringify(callerBody(isAuthenticated, { reason }));
      const blob = new Blob([body], { type: 'application/json' });
      return navigator.sendBeacon?.(`/api/inbound-calls/${id}/cancel`, blob) || false;
    } catch {
      return false;
    }
  },
  async handoffAi(id, { isAuthenticated = false } = {}) {
    const { data } = await api.post(`/inbound-calls/${id}/handoff-ai`, callerBody(isAuthenticated));
    return data.data;
  },
  async leaveContact(id, { phone, isAuthenticated = false } = {}) {
    const { data } = await api.post(`/inbound-calls/${id}/contact`, callerBody(isAuthenticated, { phone }));
    return data.data;
  },
  async callerToken(id, { isAuthenticated = false } = {}) {
    const { data } = await api.get(`/inbound-calls/${id}/token`, { params: callerParams(isAuthenticated) });
    return data.data;
  },

  // --- редактор ---
  async me() {
    const { data } = await api.get('/inbound-calls/me');
    return data.data;
  },
  async incoming() {
    const { data } = await api.get('/inbound-calls/incoming');
    return data.data;
  },
  async accept(id) {
    const { data } = await api.post(`/inbound-calls/${id}/accept`);
    return data.data;
  },
  async decline(id) {
    const { data } = await api.post(`/inbound-calls/${id}/decline`);
    return data.data;
  },
  async hangup(id, reason = null) {
    const { data } = await api.post(`/inbound-calls/${id}/hangup`, { reason });
    return data.data;
  },
  hangupBeacon(id, reason = 'dropped') {
    try {
      const blob = new Blob([JSON.stringify({ reason })], { type: 'application/json' });
      return navigator.sendBeacon?.(`/api/inbound-calls/${id}/hangup`, blob) || false;
    } catch {
      return false;
    }
  },
  async editorToken(id) {
    const { data } = await api.get(`/inbound-calls/${id}/token`, { params: { as: 'editor' } });
    return data.data;
  },
  async recordingAllowed() {
    const { data } = await api.get('/inbound-calls/recording-allowed');
    return data.data;
  },
  async recordingSkipped(id) {
    await api.post(`/inbound-calls/${id}/recording-skipped`);
  },
  async uploadRecording(id, blob, { offset = 0, final = false } = {}) {
    const form = new FormData();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    form.append('file', blob, `inbound-${id}.${ext}`);
    form.append('offset', String(offset));
    form.append('final', final ? '1' : '0');
    const { data } = await api.post(`/inbound-calls/${id}/recording`, form);
    return data.data;
  },
  recordingUrl(id) {
    return `/api/inbound-calls/${id}/recording`;
  },

  // --- журнал / настройки ---
  async journal(params = {}) {
    const { data } = await api.get('/inbound-calls', { params });
    return data.data;
  },
  async unseenCount() {
    const { data } = await api.get('/inbound-calls/unseen-count');
    return Number(data.data?.count || 0);
  },
  async markSeen() {
    await api.post('/inbound-calls/seen');
  },
  async deleteCalls(ids) {
    const { data } = await api.post('/inbound-calls/delete', { ids });
    return data.data;
  },
  async getSettings() {
    const { data } = await api.get('/inbound-calls/settings');
    return data.data;
  },
  async saveSettings(poolUserIds) {
    const { data } = await api.put('/inbound-calls/settings', { pool_user_ids: poolUserIds });
    return data.data;
  }
};

export default inboundCallService;

/** Микрофон до сети (жест пользователя ещё жив). */
export async function captureMicrophone() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    const error = new Error('Microphone requires HTTPS');
    error.name = 'NotSupportedError';
    throw error;
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false });
  } catch (error) {
    if (!['OverconstrainedError', 'NotReadableError', 'AbortError', 'TypeError'].includes(error?.name)) throw error;
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
}

const IN_APP_UA = /Telegram|FBAN|FBAV|Instagram|VKClient|vkontakte|Line\/|MicroMessenger|; wv\)/i;

export function micPlatform() {
  const ua = navigator.userAgent || '';
  if (IN_APP_UA.test(ua)) return 'inapp';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/** blocked | inapp | busy | missing */
export function micErrorKind(error) {
  switch (error?.name) {
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    case 'NotSupportedError':
      return 'inapp';
    default:
      return micPlatform() === 'inapp' ? 'inapp' : 'blocked';
  }
}

/** granted | prompt | denied | unknown; onChange — при смене разрешения в настройках сайта. */
export async function micPermissionState(onChange) {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' });
    if (!status) return 'unknown';
    if (onChange) status.onchange = () => onChange(status.state);
    return status.state;
  } catch {
    return 'unknown';
  }
}

export function stopStream(stream) {
  stream?.getTracks?.().forEach((t) => {
    try { t.stop(); } catch { /* ignore */ }
  });
}

/**
 * Только аудио: публикуем свой микрофон, играем чужой звук.
 * onStatus: connecting | connected | reconnecting | disconnected
 */
export function createInboundAudioRoom({ onStatus, onRemoteTrack } = {}) {
  let room = null;
  let micPublication = null;
  let closedByUs = false;
  let lk = null;
  const audioElements = new Set();

  function attachRemote(track) {
    if (track.kind !== lk.Track.Kind.Audio) return;
    const element = track.attach();
    element.autoplay = true;
    element.style.display = 'none';
    document.body.appendChild(element);
    audioElements.add(element);
    element.play?.().catch(() => {
      const unlock = () => {
        element.play?.().catch(() => {});
        document.removeEventListener('pointerdown', unlock);
      };
      document.addEventListener('pointerdown', unlock, { passive: true });
    });
    onRemoteTrack?.(track.mediaStreamTrack);
  }

  async function connect({ url, token, micStream }) {
    closedByUs = false;
    onStatus?.('connecting');
    lk = lk || await import('livekit-client');
    const { Room, RoomEvent, Track } = lk;
    room = new Room({ adaptiveStream: false, dynacast: false });
    room
      .on(RoomEvent.TrackSubscribed, (track) => attachRemote(track))
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => {
          audioElements.delete(el);
          el.remove();
        });
      })
      .on(RoomEvent.Reconnecting, () => onStatus?.('reconnecting'))
      .on(RoomEvent.Reconnected, () => onStatus?.('connected'))
      .on(RoomEvent.Disconnected, () => {
        if (!closedByUs) onStatus?.('disconnected');
      });
    await room.connect(url, token, { autoSubscribe: true });
    const micTrack = micStream?.getAudioTracks?.()[0];
    if (micTrack) {
      micPublication = await room.localParticipant.publishTrack(micTrack, { source: Track.Source.Microphone });
    }
    room.remoteParticipants.forEach((participant) => {
      participant.trackPublications.forEach((pub) => {
        if (pub.isSubscribed && pub.track) attachRemote(pub.track);
      });
    });
    onStatus?.('connected');
    return room;
  }

  async function setMuted(muted) {
    try {
      if (muted) await micPublication?.mute?.();
      else await micPublication?.unmute?.();
    } catch { /* ignore */ }
  }

  async function disconnect() {
    closedByUs = true;
    try { await room?.disconnect(); } catch { /* ignore */ }
    room = null;
    micPublication = null;
    audioElements.forEach((el) => {
      try { el.remove(); } catch { /* ignore */ }
    });
    audioElements.clear();
  }

  return { connect, setMuted, disconnect };
}

function pickRecorderMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(mime)) return mime;
  }
  return '';
}

/**
 * Запись у редактора: свой микрофон + звук звонящего → MediaRecorder.
 * Каждые ~30 с дописывает новые куски на сервер; stop() шлёт последний кусок с final=1.
 */
export function createInboundRecorder({ callId, micStream, onError } = {}) {
  let ctx = null;
  let dest = null;
  let recorder = null;
  let uploadTimer = null;
  let uploadedBytes = 0;
  let uploading = null;
  let disabled = false;
  const chunks = [];
  let sentChunks = 0;

  function start() {
    if (typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') return false;
    try {
      ctx = new AudioContext();
      ctx.resume?.().catch(() => {});
      dest = ctx.createMediaStreamDestination();
      if (micStream) ctx.createMediaStreamSource(micStream).connect(dest);
      const mime = pickRecorderMime();
      recorder = mime ? new MediaRecorder(dest.stream, { mimeType: mime }) : new MediaRecorder(dest.stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.start(1000);
      uploadTimer = setInterval(() => { flush(false); }, RECORDING_UPLOAD_EVERY_MS);
      return true;
    } catch (error) {
      onError?.(error);
      return false;
    }
  }

  function addRemoteTrack(mediaStreamTrack) {
    if (!ctx || !dest || !mediaStreamTrack) return;
    try {
      ctx.createMediaStreamSource(new MediaStream([mediaStreamTrack])).connect(dest);
    } catch (error) {
      onError?.(error);
    }
  }

  async function sendPending(final) {
    if (disabled) return;
    const type = recorder?.mimeType || 'audio/webm';
    const fresh = chunks.slice(sentChunks);
    if (!fresh.length && !final) return;
    const blob = new Blob(fresh, { type });
    const count = chunks.length;
    try {
      const out = await inboundCallService.uploadRecording(callId, blob, { offset: uploadedBytes, final });
      uploadedBytes = Number(out?.bytes) || uploadedBytes + blob.size;
      sentChunks = count;
    } catch (error) {
      const code = error.response?.data?.code;
      if (code === 'OFFSET_MISMATCH') {
        const full = new Blob(chunks.slice(0, count), { type });
        const out = await inboundCallService.uploadRecording(callId, full, { offset: 0, final });
        uploadedBytes = Number(out?.bytes) || full.size;
        sentChunks = count;
        return;
      }
      if (code === 'DISK_LOW' || code === 'UPLOAD_WINDOW_CLOSED') disabled = true;
      throw error;
    }
  }

  function flush(final) {
    const run = async () => {
      if (uploading) await uploading.catch(() => {});
      await sendPending(final);
    };
    uploading = run().catch((error) => onError?.(error));
    return uploading;
  }

  async function stop() {
    if (uploadTimer) clearInterval(uploadTimer);
    uploadTimer = null;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        try { recorder.stop(); } catch { resolve(); }
      });
    }
    recorder = null;
    await flush(true);
    try { await ctx?.close(); } catch { /* ignore */ }
    ctx = null;
    dest = null;
  }

  return { start, addRemoteTrack, stop };
}
