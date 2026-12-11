/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Связь с объявлением: звонок через book-call editor;
 * чат — гость → public редактора, вошедший → public автора.
 */

const db = require('../db');
const { listingPath } = require('../utils/listingsPath');
const settingsService = require('./voiceCallSettingsService');
const conversationService = require('./conversationService');
const identityService = require('./identity-service');
const encryptionUtils = require('../utils/encryptionUtils');
const logger = require('../utils/logger');

const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://b2-b4.com').replace(/\/$/, '');

async function getBookingEditorId() {
  const settings = await settingsService.getSettings();
  const id = settings.booking_editor_user_id ? Number(settings.booking_editor_user_id) : null;
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function resolvePageMeta(pageId) {
  const id = Number(pageId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const { rows } = await db.getQuery()(
    `SELECT id, slug, owner_user_id, title
     FROM admin_pages_simple
     WHERE id = $1 AND status = 'published' AND show_in_blog = TRUE
     LIMIT 1`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;
  const slug = row.slug || String(row.id);
  return {
    id: row.id,
    slug,
    title: row.title || slug,
    owner_user_id: row.owner_user_id ? Number(row.owner_user_id) : null,
    url: `${FRONTEND_URL}${listingPath(slug)}`,
  };
}

async function getPublicStatus() {
  const editorId = await getBookingEditorId();
  return {
    editor_configured: Boolean(editorId),
    booking_editor_user_id: editorId,
  };
}

/**
 * Тень пользователя для web-гостя, чтобы записать public-сообщение редактору.
 * Identity: web + guest_… (как session guestId).
 */
async function ensureWebGuestUserId(guestIdRaw) {
  const { normalizeWebGuestId } = require('./voiceCallOwner');
  const guestId = normalizeWebGuestId(guestIdRaw);
  if (!guestId) {
    const err = new Error('guestId обязателен');
    err.status = 400;
    err.code = 'GUEST_ID_REQUIRED';
    throw err;
  }
  const existing = await identityService.findUserByIdentity('web', guestId);
  if (existing?.id) return Number(existing.id);

  const { ROLES } = require('/app/shared/permissions');
  const { rows } = await db.getQuery()(
    'INSERT INTO users (role) VALUES ($1) RETURNING id',
    [ROLES.USER]
  );
  const userId = Number(rows[0].id);
  await identityService.saveIdentity(userId, 'web', guestId, true);
  logger.info(`[listingContact] Создан user ${userId} для web:${guestId}`);
  return userId;
}

/** Первое сообщение консультации: префикс и ссылка на карточку */
function buildConsultMessage(pageMeta, prefix) {
  const head = String(prefix || 'Консультация:').trim() || 'Консультация:';
  return `${head} ${pageMeta.url}`;
}

/**
 * Гость → public чат редактора; вошедший → public чат автора.
 * @returns {{ success: true, targetUserId: number, pageId: number, message: string }}
 */
async function sendListingConsult({ pageId, sessionUserId, guestId, messagePrefix }) {
  const page = await resolvePageMeta(pageId);
  if (!page) {
    const err = new Error('Объявление не найдено');
    err.status = 404;
    err.code = 'PAGE_NOT_FOUND';
    throw err;
  }

  const authId = Number(sessionUserId);
  const isAuth = Number.isInteger(authId) && authId > 0;
  let senderId;
  let targetUserId;

  if (isAuth) {
    senderId = authId;
    targetUserId = page.owner_user_id;
    if (!targetUserId) {
      const err = new Error('У объявления нет автора');
      err.status = 400;
      err.code = 'NO_OWNER';
      throw err;
    }
    if (senderId === targetUserId) {
      const err = new Error('Нельзя писать себе по своему объявлению');
      err.status = 400;
      err.code = 'OWN_LISTING';
      throw err;
    }
  } else {
    const editorId = await getBookingEditorId();
    if (!editorId) {
      const err = new Error('Редактор для консультаций не настроен');
      err.status = 503;
      err.code = 'EDITOR_NOT_CONFIGURED';
      throw err;
    }
    targetUserId = editorId;
    senderId = await ensureWebGuestUserId(guestId);
    if (senderId === targetUserId) {
      const err = new Error('Некорректный получатель');
      err.status = 400;
      err.code = 'INVALID_TARGET';
      throw err;
    }
  }

  const content = buildConsultMessage(page, messagePrefix);
  const conversation = await conversationService.getOrCreatePublicConversation(senderId, targetUserId);
  const encryptionKey = encryptionUtils.getEncryptionKey();

  const { rows: inserted } = await db.getQuery()(
    `INSERT INTO messages (
      conversation_id, sender_id,
      sender_type_encrypted, content_encrypted, channel_encrypted,
      role_encrypted, direction_encrypted,
      message_type, user_id, role, direction, metadata, created_at
    ) VALUES (
      $1, $2,
      encrypt_text($3, $9), encrypt_text($4, $9), encrypt_text($5, $9),
      encrypt_text($6, $9), encrypt_text($7, $9),
      'public', $8, 'user', 'incoming', $10::jsonb, NOW()
    )
    RETURNING id`,
    [
      conversation.id,
      senderId,
      'user',
      content,
      'web',
      'user',
      'incoming',
      targetUserId,
      encryptionKey,
      JSON.stringify({
        listing_consult: true,
        page_id: page.id,
        page_slug: page.slug,
        guest: !isAuth,
      }),
    ]
  );

  if (isAuth) {
    await require('./contactInboundLinkService').record({
      ownerId: targetUserId,
      senderId,
      cardType: 'page',
      cardId: page.id,
    });
    require('./messageEmailNotifyService').notifyNewMessage({
      conversationId: conversation.id,
      recipientId: targetUserId,
      senderId,
    });
  }

  // Всплывающее окно, звук и счётчик у получателя (как у сообщений через unifiedMessageProcessor)
  require('./inboxNoticeService').notifyNewMessageInBackground({
    recipientId: targetUserId,
    senderId,
    conversationId: conversation.id,
    messageId: inserted[0]?.id,
    messageType: 'public',
    content,
  });

  try {
    const { broadcastMessagesUpdate } = require('../wsHub');
    broadcastMessagesUpdate({ userId: targetUserId });
    broadcastMessagesUpdate({ userId: senderId });
  } catch (e) {
    logger.warn(`[listingContact] ws notify: ${e.message}`);
  }

  return {
    success: true,
    targetUserId,
    pageId: page.id,
    slug: page.slug,
    message: content,
  };
}

module.exports = {
  getBookingEditorId,
  resolvePageMeta,
  getPublicStatus,
  ensureWebGuestUserId,
  sendListingConsult,
};
