/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import api from '../api/axios';

let statusCache = null;
let statusPromise = null;
const STATUS_TTL_MS = 60_000;

function normalizeGuestId(raw) {
  const id = String(raw || '').trim();
  if (!id) return '';
  if (id.startsWith('guest_')) return id;
  if (id.startsWith('web:')) return id.replace(/^web:/, '') || '';
  return `guest_${id}`;
}

function ensureGuestId() {
  let id = '';
  try {
    id = normalizeGuestId(localStorage.getItem('guestId') || '');
  } catch {
    id = '';
  }
  if (id) return id;
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  const hex = Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
  id = `guest_${hex}`;
  try {
    localStorage.setItem('guestId', id);
  } catch {
    /* ignore */
  }
  return id;
}

const listingContactService = {
  async getStatus({ force = false } = {}) {
    const now = Date.now();
    if (!force && statusCache && now - statusCache.at < STATUS_TTL_MS) {
      return statusCache.data;
    }
    if (!force && statusPromise) return statusPromise;
    statusPromise = api
      .get('/blog/listing-contact/status')
      .then((res) => {
        statusCache = { data: res.data, at: Date.now() };
        return res.data;
      })
      .finally(() => {
        statusPromise = null;
      });
    return statusPromise;
  },

  /**
   * Гость → редактор; вошедший → автор. Сообщение «Консультация: url».
   * @param {{ pageId: number, messagePrefix?: string, isAuthenticated?: boolean }} opts
   */
  async consult({ pageId, messagePrefix, isAuthenticated = false } = {}) {
    const body = { pageId: Number(pageId) };
    if (messagePrefix) body.messagePrefix = messagePrefix;
    if (!isAuthenticated) {
      body.guestId = ensureGuestId();
    }
    const { data } = await api.post('/blog/listing-contact/consult', body, {
      withCredentials: true,
    });
    return data;
  },
};

export default listingContactService;
