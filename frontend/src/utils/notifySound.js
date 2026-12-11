/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Громкий сигнал «динь-дон» для входящих сообщений и приглашений в конференцию (Web Audio, без файлов).
 * Браузер разрешает звук только после первого клика/клавиши на странице — до этого сигнал молча пропускается.
 */

const TONES = [
  { freq: 1046.5, at: 0, length: 0.32 },
  { freq: 784, at: 0.24, length: 0.4 },
];
const PEAK_GAIN = 0.9;
const MIN_INTERVAL_MS = 1500;

let ctx = null;
let primed = false;
let lastPlayedAt = 0;

function getContext() {
  if (ctx) return ctx;
  const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

function unlock() {
  const audio = getContext();
  if (audio?.state === 'suspended') audio.resume().catch(() => {});
}

/** Один раз на вкладку: первый жест пользователя «размораживает» AudioContext */
export function primeNotifySound() {
  if (primed || typeof window === 'undefined') return;
  primed = true;
  ['pointerdown', 'keydown', 'touchstart'].forEach((type) => {
    window.addEventListener(type, unlock, { passive: true, capture: true });
  });
}

export function playNotifySound() {
  const now = Date.now();
  if (now - lastPlayedAt < MIN_INTERVAL_MS) return;
  const audio = getContext();
  if (!audio || audio.state !== 'running') return;
  lastPlayedAt = now;

  const compressor = audio.createDynamicsCompressor();
  compressor.connect(audio.destination);
  const start = audio.currentTime + 0.01;

  TONES.forEach(({ freq, at, length }) => {
    const t0 = start + at;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(PEAK_GAIN, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
    gain.connect(compressor);
    // Основной тон + октава выше: звонче и слышнее на слабых динамиках телефонов
    [
      { type: 'triangle', mult: 1, level: 1 },
      { type: 'sine', mult: 2, level: 0.35 },
    ].forEach(({ type, mult, level }) => {
      const osc = audio.createOscillator();
      const partial = audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq * mult, t0);
      partial.gain.value = level;
      osc.connect(partial).connect(gain);
      osc.start(t0);
      osc.stop(t0 + length + 0.02);
    });
  });
}
