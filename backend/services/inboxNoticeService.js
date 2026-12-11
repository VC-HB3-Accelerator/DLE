/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Входящие на сайте: личное WS-уведомление получателю и счётчик непрочитанных
 * (public — по admin_read_messages(получатель, отправитель), admin_chat — как /private/unread-count).
 */
'use strict';

const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');

const PREVIEW_LENGTH = 120;

function validUserId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function senderDisplayName(senderId) {
  const { rows } = await db.getQuery()(
    `SELECT
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
            ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
            ELSE decrypt_text(last_name_encrypted, $2) END AS last_name
     FROM users WHERE id = $1`,
    [senderId, getEncryptionKey()]
  );
  const user = rows[0] || {};
  return [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
}

function sendUnreadChanged(userId) {
  try {
    require('../wsHub').sendToUser(userId, { type: 'inbox-unread-changed', timestamp: Date.now() });
  } catch {
    /* optional */
  }
}

/** Отправителям: получатель readerId прочитал их public — перекрасить точку статуса */
function sendMessagesRead(senderIds, readerId) {
  const reader = validUserId(readerId);
  const targets = [...new Set((senderIds || []).map(validUserId))].filter((id) => id && id !== reader);
  if (!reader || !targets.length) return;
  try {
    const { sendToUser } = require('../wsHub');
    targets.forEach((id) => sendToUser(id, { type: 'messages-read', readerId: reader, timestamp: Date.now() }));
  } catch {
    /* optional */
  }
}

async function notifyNewMessage({ recipientId, senderId, conversationId, messageId, messageType, content }) {
  const to = validUserId(recipientId);
  const from = validUserId(senderId);
  if (!to || !from || to === from || !['public', 'admin_chat'].includes(messageType)) return;
  try {
    const text = String(content || '').replace(/\s+/g, ' ').trim();
    require('../wsHub').sendToUser(to, {
      type: 'new-message-notice',
      messageId,
      conversationId,
      messageType,
      senderId: from,
      senderName: await senderDisplayName(from),
      preview: text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text,
      timestamp: Date.now(),
    });
  } catch (error) {
    logger.warn(`[inboxNotice] user=${to}: ${error.message}`);
  }
}

function notifyNewMessageInBackground(params) {
  setImmediate(() => {
    notifyNewMessage(params).catch(() => {});
  });
}

async function countUnread(userId) {
  const me = validUserId(userId);
  if (!me) return { public: 0, private: 0, total: 0 };
  const { rows } = await db.getQuery()(
    `SELECT
       (SELECT COUNT(*) FROM messages m
         WHERE m.user_id = $1
           AND m.message_type = 'public'
           AND m.sender_id IS NOT NULL
           AND m.sender_id <> $1
           AND m.role = 'user'
           AND COALESCE(m.direction, 'incoming') = 'incoming'
           AND m.created_at > COALESCE(
             (SELECT arm.last_read_at FROM admin_read_messages arm
               WHERE arm.admin_id = $1 AND arm.user_id = m.sender_id),
             '-infinity'::timestamp)
       ) AS public_count,
       (SELECT COUNT(*) FROM messages m
         INNER JOIN conversations c ON m.conversation_id = c.id
         INNER JOIN conversation_participants cp ON c.id = cp.conversation_id
         WHERE cp.user_id = $1
           AND c.conversation_type = 'private'
           AND m.message_type = 'admin_chat'
           AND m.user_id = $1
           AND m.sender_id != $1
           AND m.created_at > COALESCE(cp.cleared_at, '-infinity'::timestamp)
           AND NOT EXISTS (
             SELECT 1 FROM admin_read_messages arm
              WHERE arm.admin_id = $1 AND arm.user_id = $1 AND arm.last_read_at >= m.created_at)
       ) AS private_count`,
    [me]
  );
  const publicCount = Number(rows[0]?.public_count) || 0;
  const privateCount = Number(rows[0]?.private_count) || 0;
  return { public: publicCount, private: privateCount, total: publicCount + privateCount };
}

/** peerId — чужая карточка; без peerId — своя карточка: все входящие public. */
async function markPublicRead(userId, peerId = null) {
  const me = validUserId(userId);
  if (!me) return;
  const peer = validUserId(peerId);
  if (peer && peer !== me) {
    await db.getQuery()(
      `INSERT INTO admin_read_messages (admin_id, user_id, last_read_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (admin_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at`,
      [me, peer]
    );
    sendMessagesRead([peer], me);
  } else {
    const { rows } = await db.getQuery()(
      `INSERT INTO admin_read_messages (admin_id, user_id, last_read_at)
       SELECT $1, m.sender_id, NOW()
         FROM messages m
        WHERE m.user_id = $1
          AND m.message_type = 'public'
          AND m.sender_id IS NOT NULL
          AND m.sender_id <> $1
        GROUP BY m.sender_id
       ON CONFLICT (admin_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at
       RETURNING user_id`,
      [me]
    );
    sendMessagesRead(rows.map((r) => r.user_id), me);
  }
  sendUnreadChanged(me);
}

module.exports = {
  notifyNewMessageInBackground,
  countUnread,
  markPublicRead,
  sendUnreadChanged,
  sendMessagesRead,
};
