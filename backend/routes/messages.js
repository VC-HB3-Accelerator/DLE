/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const db = require('../db');
const logger = require('../utils/logger');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');
const { broadcastMessagesUpdate } = require('../wsHub');
const botManager = require('../services/botManager');
const universalGuestService = require('../services/UniversalGuestService');
const { isUserBlocked } = require('../utils/userUtils');
const { requireAuth } = require('../middleware/auth');
const { requirePermission, requireBroadcastScoped } = require('../middleware/permissions');
// НОВАЯ СИСТЕМА РОЛЕЙ: используем shared/permissions.js
const { hasPermission, ROLES, PERMISSIONS } = require('/app/shared/permissions');
const { attachmentMetaFromRow, attachmentMetasForRows, chatUploadMiddleware, chatMediaRateLimit, prepareChatAttachment, mediaTooLargePayload, MEDIA_MAX_BYTES } = require('../utils/chatMedia');
const chatRoleCapabilitiesService = require('../services/chatRoleCapabilitiesService');
const broadcastService = require('../services/broadcastService');
const broadcastQueueService = require('../services/broadcastQueueService');
const broadcastSendService = require('../services/broadcastSendService');
const broadcastAiAgentService = require('../services/broadcastAiAgentService');
const broadcastDraftService = require('../services/broadcastDraftService');
const emailTrackingService = require('../services/emailTrackingService');
const messageHideService = require('../services/messageHideService');

const broadcastUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 }
});
const chatUpload = chatUploadMiddleware(multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MEDIA_MAX_BYTES, files: 1 }
}).array('attachments', 1));

router.get('/public', requireAuth, async (req, res) => {
  const userId = req.query.userId;
  const currentUserId = req.user.id;
  
  // Параметры пагинации
  const limit = parseInt(req.query.limit, 10) || 30;
  const offset = parseInt(req.query.offset, 10) || 0;
  const countOnly = req.query.count_only === 'true';

  // Получаем ключ шифрования
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();

  const parseMetadata = (rawMetadata) => {
    if (!rawMetadata) {
      return {};
    }

    if (typeof rawMetadata === 'object') {
      return rawMetadata;
    }

    try {
      return JSON.parse(rawMetadata);
    } catch (error) {
      logger.warn('[messages/public] Не удалось распарсить metadata гостевого сообщения:', error?.message);
      return {};
    }
  };

  try {
    // Публичные сообщения видны на главной странице пользователя
    const targetUserId = userId || currentUserId;
    const isGuestContact = typeof targetUserId === 'string' && targetUserId.startsWith('guest_');

    if (isGuestContact) {
      const guestId = parseInt(targetUserId.replace('guest_', ''), 10);

      if (Number.isNaN(guestId)) {
        return res.status(400).json({ error: 'Invalid guest ID format' });
      }

      const guestIdentifierResult = await db.getQuery()(
        `WITH decrypted_guest AS (
           SELECT 
             id,
             decrypt_text(identifier_encrypted, $2) AS guest_identifier,
             channel
           FROM unified_guest_messages
           WHERE user_id IS NULL
         )
         SELECT guest_identifier, channel
         FROM decrypted_guest
         GROUP BY guest_identifier, channel
         HAVING MIN(id) = $1
         LIMIT 1`,
        [guestId, encryptionKey]
      );

      if (guestIdentifierResult.rows.length === 0) {
        return res.json({
          success: true,
          messages: [],
          total: 0,
          limit,
          offset,
          hasMore: false
        });
      }

      const guestIdentifier = guestIdentifierResult.rows[0].guest_identifier;
      const guestChannel = guestIdentifierResult.rows[0].channel;

      if (countOnly) {
        const countResult = await db.getQuery()(
          `SELECT COUNT(*) 
             FROM unified_guest_messages 
             WHERE decrypt_text(identifier_encrypted, $2) = $1`,
          [guestIdentifier, encryptionKey]
        );
        const totalCount = parseInt(countResult.rows[0].count, 10);
        return res.json({ success: true, count: totalCount, total: totalCount });
      }

      const messagesResult = await db.getQuery()(
        `SELECT 
           id,
           decrypt_text(content_encrypted, $3) AS content,
           is_ai,
           metadata,
           channel,
           created_at,
           decrypt_text(attachment_filename_encrypted, $3) AS attachment_filename,
           decrypt_text(attachment_mimetype_encrypted, $3) AS attachment_mimetype,
           attachment_size
         FROM unified_guest_messages
         WHERE decrypt_text(identifier_encrypted, $3) = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $4`,
        [guestIdentifier, limit, encryptionKey, offset]
      );

      const countResult = await db.getQuery()(
        `SELECT COUNT(*) 
           FROM unified_guest_messages 
           WHERE decrypt_text(identifier_encrypted, $2) = $1`,
        [guestIdentifier, encryptionKey]
      );
      const totalCount = parseInt(countResult.rows[0].count, 10);

      const guestAttachmentMetas = await attachmentMetasForRows(
        messagesResult.rows.map((row) => ({
          id: row.id,
          attachment_filename: row.attachment_filename,
          attachment_mimetype: row.attachment_mimetype,
          attachment_size: row.attachment_size,
          metadata: parseMetadata(row.metadata)
        })),
        { guest: true }
      );

      const mappedMessages = messagesResult.rows.map((row, i) => {
        const metadata = parseMetadata(row.metadata);
        const baseMessage = {
          id: row.id,
          user_id: targetUserId,
          sender_id: row.is_ai ? null : targetUserId,
          sender_type: row.is_ai ? 'assistant' : 'user',
          content: row.content,
          channel: row.channel || guestChannel,
          role: row.is_ai ? 'assistant' : 'user',
          direction: row.is_ai ? 'out' : 'in',
          created_at: row.created_at,
          message_type: 'public',
          is_ai: row.is_ai,
          metadata,
          last_read_at: null
        };

        if (guestAttachmentMetas[i]) baseMessage.attachments = [guestAttachmentMetas[i]];

        if (metadata.consentRequired !== undefined) {
          baseMessage.consentRequired = metadata.consentRequired;
        }
        if (metadata.consentDocuments) {
          baseMessage.consentDocuments = metadata.consentDocuments;
        }
        if (metadata.autoConsentOnReply !== undefined) {
          baseMessage.autoConsentOnReply = metadata.autoConsentOnReply;
        }
        if (metadata.telegramBotUrl) {
          baseMessage.telegramBotUrl = metadata.telegramBotUrl;
        }
        if (metadata.supportEmail) {
          baseMessage.supportEmail = metadata.supportEmail;
        }

        return baseMessage;
      });

      const orderedMessages = mappedMessages.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

      return res.json({
        success: true,
        messages: orderedMessages,
        total: totalCount,
        limit,
        offset,
        hasMore: offset + limit < totalCount,
        guest: {
          identifier: guestIdentifier,
          channel: guestChannel
        }
      });
    }

    const sameCard = String(targetUserId) === String(currentUserId);
    let editorSeesAll = false;
    if (!sameCard && !String(targetUserId).startsWith('guest_')) {
      const accessResolver = require('../services/accessResolverService');
      const access = await accessResolver.resolveAccess(currentUserId);
      const ok = await accessResolver.canViewContact(access, targetUserId, currentUserId)
        || await accessResolver.isCardChatPeer(currentUserId, targetUserId);
      if (!ok) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }
      editorSeesAll = access?.role === ROLES.EDITOR || access?.dataScope === 'global';
    }
    // Своя: ИИ + public-стена карточки.
    // Чужая: public только между парой.
    // Редактор: все сообщения этого пользователя, кроме приватных (admin_chat — только в личных).
    const { contactCardMessageIncludes } = require('../services/chatSystemRules');
    const {
      includePublicPeer,
      includePublicOnCard,
      includeTargetUserChat,
      includeAllOfUser
    } = contactCardMessageIncludes({ sameCard, editorSeesAll });

    // Если нужен только подсчет
    if (countOnly) {
      const countResult = await db.getQuery()(
        `SELECT COUNT(*) FROM messages m
         WHERE (
           ($6::boolean AND (m.user_id = $1 OR m.sender_id = $1) AND m.message_type IS DISTINCT FROM 'admin_chat')
           OR (
             NOT $6::boolean AND (
               ($3::boolean AND m.message_type = 'public' AND ((m.user_id = $1 AND m.sender_id = $2) OR (m.user_id = $2 AND m.sender_id = $1)))
               OR ($5::boolean AND m.message_type = 'public' AND m.user_id = $1)
               OR ($4::boolean AND m.message_type = 'user_chat' AND m.user_id = $1)
             )
           )
         )
         AND ${messageHideService.notHiddenSql('m', '$2')}`,
        [targetUserId, currentUserId, includePublicPeer, includeTargetUserChat, includePublicOnCard, includeAllOfUser]
      );
      const totalCount = parseInt(countResult.rows[0].count, 10);
      return res.json({ success: true, count: totalCount, total: totalCount });
    }
    
    // Своя карточка → user_chat (ИИ) + public на этой карточке (посетители + ИИ §3.4).
    // Чужой peer → только public между парой.
    // Редактор → все сообщения пользователя (user_id или sender_id), кроме admin_chat.
    const result = await db.getQuery()(
      `SELECT m.id, m.user_id, m.sender_id, decrypt_text(m.sender_type_encrypted, $2) as sender_type, 
              decrypt_text(m.content_encrypted, $2) as content, 
              decrypt_text(m.channel_encrypted, $2) as channel, 
              decrypt_text(m.role_encrypted, $2) as role, 
              decrypt_text(m.direction_encrypted, $2) as direction, 
              m.created_at, m.message_type,
              m.attachment_filename, m.attachment_mimetype, m.attachment_size, m.metadata,
              arm.last_read_at,
              CASE WHEN m.message_type = 'public' AND m.sender_id = $5 AND m.user_id <> $5 THEN EXISTS (
                SELECT 1 FROM admin_read_messages rr
                 WHERE rr.admin_id = m.user_id AND rr.user_id = m.sender_id AND rr.last_read_at >= m.created_at
              ) END AS recipient_read
       FROM messages m
       LEFT JOIN admin_read_messages arm ON arm.user_id = m.user_id AND arm.admin_id = $5
       WHERE (
         ($9::boolean AND (m.user_id = $1 OR m.sender_id = $1) AND m.message_type IS DISTINCT FROM 'admin_chat')
         OR (
           NOT $9::boolean AND (
             ($6::boolean AND m.message_type = 'public' AND ((m.user_id = $1 AND m.sender_id = $5) OR (m.user_id = $5 AND m.sender_id = $1)))
             OR ($8::boolean AND m.message_type = 'public' AND m.user_id = $1)
             OR ($7::boolean AND m.message_type = 'user_chat' AND m.user_id = $1)
           )
         )
       )
         AND ${messageHideService.notHiddenSql('m', '$5')}
       ORDER BY m.created_at ASC
       LIMIT $3 OFFSET $4`,
      [targetUserId, encryptionKey, limit, offset, currentUserId, includePublicPeer, includeTargetUserChat, includePublicOnCard, includeAllOfUser]
    );
    
    // Получаем общее количество для пагинации
    const countResult = await db.getQuery()(
      `SELECT COUNT(*) FROM messages m
       WHERE (
         ($6::boolean AND (m.user_id = $1 OR m.sender_id = $1) AND m.message_type IS DISTINCT FROM 'admin_chat')
         OR (
           NOT $6::boolean AND (
             ($3::boolean AND m.message_type = 'public' AND ((m.user_id = $1 AND m.sender_id = $2) OR (m.user_id = $2 AND m.sender_id = $1)))
             OR ($5::boolean AND m.message_type = 'public' AND m.user_id = $1)
             OR ($4::boolean AND m.message_type = 'user_chat' AND m.user_id = $1)
           )
         )
       )
         AND ${messageHideService.notHiddenSql('m', '$2')}`,
      [targetUserId, currentUserId, includePublicPeer, includeTargetUserChat, includePublicOnCard, includeAllOfUser]
    );
    const totalCount = parseInt(countResult.rows[0].count, 10);

    const publicAttachmentMetas = await attachmentMetasForRows(result.rows, { guest: false });
    const publicMessages = result.rows.map((row, i) => {
      return {
        ...row,
        attachments: publicAttachmentMetas[i] ? [publicAttachmentMetas[i]] : null
      };
    });
    
    res.json({
      success: true,
      messages: publicMessages,
      total: totalCount,
      limit,
      offset,
      hasMore: offset + limit < totalCount
    });
  } catch (e) {
    logger.error('[messages/public] DB error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/private - получить приватные сообщения текущего пользователя
router.get('/private', requireAuth, async (req, res) => {
  const currentUserId = req.user.id;
  
  // Параметры пагинации
  const limit = parseInt(req.query.limit, 10) || 30;
  const offset = parseInt(req.query.offset, 10) || 0;
  const countOnly = req.query.count_only === 'true';

  // Получаем ключ шифрования
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();

  try {
    // Если нужен только подсчет
    if (countOnly) {
      const countResult = await db.getQuery()(
        `SELECT COUNT(*) FROM messages WHERE user_id = $1 AND message_type = 'admin_chat'`,
        [currentUserId]
      );
      const totalCount = parseInt(countResult.rows[0].count, 10);
      return res.json({ success: true, count: totalCount, total: totalCount });
    }
    
    // Приватные сообщения видны только в личных сообщениях
    const result = await db.getQuery()(
      `SELECT m.id, m.user_id, decrypt_text(m.sender_type_encrypted, $2) as sender_type, 
              decrypt_text(m.content_encrypted, $2) as content, 
              decrypt_text(m.channel_encrypted, $2) as channel, 
              decrypt_text(m.role_encrypted, $2) as role, 
              decrypt_text(m.direction_encrypted, $2) as direction, 
              m.created_at, m.message_type,
              arm.last_read_at
       FROM messages m
       LEFT JOIN admin_read_messages arm ON arm.user_id = m.user_id AND arm.admin_id = $5
       WHERE m.user_id = $1 AND m.message_type = 'admin_chat'
       ORDER BY m.created_at DESC
       LIMIT $3 OFFSET $4`,
      [currentUserId, encryptionKey, limit, offset, currentUserId]
    );
    
    // Получаем общее количество для пагинации
      const countResult = await db.getQuery()(
        `SELECT COUNT(*) FROM messages WHERE user_id = $1 AND message_type = 'admin_chat'`,
        [currentUserId]
      );
    const totalCount = parseInt(countResult.rows[0].count, 10);
    
    res.json({
      success: true,
      messages: result.rows,
      total: totalCount,
      limit,
      offset,
      hasMore: offset + limit < totalCount
    });
  } catch (e) {
    logger.error('[messages/private] DB error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});



// УДАЛЕНО: GET /api/messages - УСТАРЕВШИЙ эндпоинт (используйте /api/messages/public или /api/messages/private)
// УДАЛЕНО: POST /api/messages - УСТАРЕВШИЙ эндпоинт (используйте /api/messages/send или /api/chat/message)

// POST /api/messages/mark-read
router.post('/mark-read', requireAuth, async (req, res) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) return res.status(401).json({ error: 'Требуется аутентификация' });

    const { userId, lastReadAt } = req.body;
    if (!userId || !lastReadAt) {
      // console.error('[ERROR] /mark-read: userId or lastReadAt missing');
      return res.status(400).json({ error: 'userId and lastReadAt required' });
    }
    await db.query(`
      INSERT INTO admin_read_messages (admin_id, user_id, last_read_at)
      VALUES ($1, $2, $3)
      ON CONFLICT (admin_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at
    `, [adminId, userId, lastReadAt]);
    const inboxNotice = require('../services/inboxNoticeService');
    inboxNotice.sendUnreadChanged(adminId);
    inboxNotice.sendMessagesRead([userId], adminId);
    res.json({ success: true });
  } catch (e) {
    logger.error('[messages/mark-read] error:', e);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// GET /api/messages/read-status
router.get('/read-status', requireAuth, async (req, res) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) return res.status(401).json({ error: 'Требуется аутентификация' });
    const result = await db.query('SELECT user_id, last_read_at FROM admin_read_messages WHERE admin_id = $1', [adminId]);
    // console.log('[DEBUG] /read-status SQL result:', result.rows);
    const map = {};
    for (const row of result.rows) {
      map[row.user_id] = row.last_read_at;
    }
    res.json(map);
  } catch (e) {
    logger.error('[messages/read-status] error:', e);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// УДАЛЕНО: Дублирующиеся endpoint'ы перенесены ниже

async function ensureBroadcastEditorAccess(req, res) {
  const accessResolver = require('../services/accessResolverService');
  const userId = req.session?.userId || req.user?.id;
  if (!userId) {
    return {
      allowed: false,
      response: res.status(401).json({ error: 'Требуется аутентификация' })
    };
  }
  const access = await accessResolver.resolveAccess(userId);
  req.viewerAccess = access;
  req.userRole = access.role;

  if (!accessResolver.canBroadcast(access)) {
    return {
      allowed: false,
      response: res.status(403).json({
        error: 'Недостаточно прав для массовой рассылки'
      })
    };
  }

  return { allowed: true, access };
}

async function loadOwnCampaign(req, res, campaignId) {
  const accessResolver = require('../services/accessResolverService');
  const viewerId = req.session?.userId || req.user?.id;
  const campaign = await broadcastService.getCampaignById(campaignId);
  if (!accessResolver.canManageBroadcastCampaign(req.viewerAccess, campaign, viewerId)) {
    res.status(404).json({ error: 'Рассылка не найдена' });
    return null;
  }
  return campaign;
}

function broadcastSenderFilter(req) {
  return req.viewerAccess?.dataScope === 'global' ? null : (req.session?.userId || req.user?.id);
}

async function ensureTemplateEditable(req, res, templateId) {
  const template = await broadcastService.getTemplateById(templateId);
  if (!template) {
    res.status(404).json({ error: 'Шаблон не найден' });
    return false;
  }
  const viewerId = req.session?.userId || req.user?.id;
  if (req.viewerAccess?.dataScope !== 'global' && Number(template.created_by) !== Number(viewerId)) {
    res.status(403).json({ error: 'Шаблон может менять только автор или редактор платформы' });
    return false;
  }
  return true;
}

router.get('/broadcast/recipients-summary', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const rawIds = String(req.query.ids || '')
    .split(',')
    .map(id => Number(id.trim()))
    .filter(id => Number.isInteger(id) && id > 0);
  const recipientIds = [...new Set(rawIds)];

  if (!recipientIds.length) {
    return res.status(400).json({ error: 'ids обязателен' });
  }

  try {
    const accessResolver = require('../services/accessResolverService');
    const viewerId = req.session?.userId || req.user?.id;
    const scopedIds = await accessResolver.filterContactIdsToScope(
      req.viewerAccess,
      recipientIds,
      viewerId
    );
    const summary = await broadcastService.getRecipientsSummary(scopedIds);
    res.json({ success: true, summary });
  } catch (error) {
    logger.error('[Messages] Broadcast recipients summary error:', error);
    res.status(500).json({ error: 'Ошибка проверки получателей' });
  }
});

router.get('/broadcast/ai-agent/settings', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const settings = await broadcastAiAgentService.getSettings();
    const defaults = broadcastAiAgentService.getDefaults();
    res.json({ success: true, settings, defaults });
  } catch (error) {
    logger.error('[Messages] Broadcast AI agent settings get error:', error);
    res.status(500).json({ error: 'Ошибка получения настроек AI-агента' });
  }
});

router.get('/broadcast/ai-agent/history', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const drafts = await broadcastDraftService.listRecentGeneratedDrafts({
      limit,
      senderId: broadcastSenderFilter(req)
    });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, drafts });
  } catch (error) {
    logger.error('[Messages] Broadcast AI agent history error:', error);
    res.status(500).json({ error: 'Ошибка получения истории генераций' });
  }
});

router.put('/broadcast/ai-agent/settings', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }
  if (req.viewerAccess?.dataScope !== 'global') {
    return res.status(403).json({ error: 'Настройки ИИ-агента рассылки меняет только редактор платформы' });
  }

  try {
    const actorId = req.user?.id || req.session?.userId || null;
    const settings = await broadcastAiAgentService.saveSettings(req.body || {}, actorId);
    const defaults = broadcastAiAgentService.getDefaults();
    res.json({ success: true, settings, defaults });
  } catch (error) {
    logger.error('[Messages] Broadcast AI agent settings save error:', error);
    res.status(500).json({ error: 'Ошибка сохранения настроек AI-агента' });
  }
});

router.get('/broadcast/ai-agent/models', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const models = await broadcastAiAgentService.listAvailableModels();
    const provider = String(req.query?.provider || '').trim().toLowerCase();
    const filtered = provider
      ? models.filter((item) => String(item.provider || '').toLowerCase() === provider)
      : models;
    res.json({ success: true, models: filtered });
  } catch (error) {
    logger.error('[Messages] Broadcast AI agent models error:', error);
    res.status(500).json({ error: 'Ошибка получения моделей' });
  }
});

router.post('/broadcast/ai-agent/preview', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const userId = Number(req.body?.userId);
  const subject = String(req.body?.subject || '').trim();
  const greeting = String(req.body?.greeting || '').trim();
  const body = String(req.body?.body || '').trim();
  const signature = String(req.body?.signature || '').trim();
  const legalFooter = String(req.body?.legal_footer || '').trim();

  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ error: 'userId обязателен' });
  }
  if (!subject && !body && !greeting) {
    return res.status(400).json({ error: 'subject, greeting или body обязательны' });
  }

  try {
    const accessResolver = require('../services/accessResolverService');
    const viewerId = req.session?.userId || req.user?.id;
    if (!(await accessResolver.canViewContact(req.viewerAccess, userId, viewerId))) {
      return res.status(403).json({ error: 'Доступ к этому контакту запрещен' });
    }
    const result = await broadcastAiAgentService.personalizeForRecipient({
      userId,
      subject,
      greeting,
      body,
      signature,
      legalFooter,
      fallbackOnError: false
    });
    res.json({ success: true, result });
  } catch (error) {
    logger.error('[Messages] Broadcast AI agent preview error:', error);
    const status = errorStatus(error);
    res.status(status).json({ error: publicErrorMessage(error, 'Ошибка персонализации', status) });
  }
});

/** HTML-превью письма рассылки (тот же compose, что SMTP). Без LLM. */
router.post('/broadcast/preview-html', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const {
      composeEmailPreview,
      resolveGreeting
    } = require('../utils/broadcastEmailCompose');
    const subject = String(req.body?.subject || '').trim();
    const greeting = resolveGreeting(req.body?.greeting);
    const body = String(req.body?.body ?? req.body?.message ?? '').trim();
    const signature = String(req.body?.signature || '').trim();
    const legalFooter = String(req.body?.legal_footer || '').trim();

    if (!body) {
      return res.status(400).json({ error: 'body обязателен' });
    }

    const preview = composeEmailPreview({
      subject,
      greeting,
      body,
      signature,
      legalFooter
    });
    res.json({ success: true, ...preview });
  } catch (error) {
    logger.error('[Messages] Broadcast preview-html error:', error);
    res.status(500).json({ error: 'Ошибка сборки превью письма' });
  }
});

router.get('/broadcast/templates', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const templates = await broadcastService.listTemplates();
    res.json({ success: true, templates });
  } catch (error) {
    logger.error('[Messages] Broadcast templates list error:', error);
    res.status(500).json({ error: 'Ошибка получения шаблонов' });
  }
});

router.post('/broadcast/templates', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const senderId = req.user?.id || req.session?.userId;
  const name = String(req.body?.name || '').trim();
  const subject = String(req.body?.subject || '').trim();
  const body = String(req.body?.body || '').trim();
  const greeting = String(req.body?.greeting || '').trim();
  const signature = String(req.body?.signature || '').trim();
  const legalFooter = String(req.body?.legal_footer || '').trim();

  if (!name) {
    return res.status(400).json({ error: 'name обязателен' });
  }

  if (!subject || !body) {
    return res.status(400).json({ error: 'subject и body обязательны' });
  }

  try {
    const template = await broadcastService.createTemplate({
      name,
      subject,
      body,
      greeting,
      signature,
      legalFooter,
      createdBy: senderId
    });
    res.status(201).json({ success: true, template });
  } catch (error) {
    logger.error('[Messages] Broadcast template create error:', error);
    res.status(500).json({ error: 'Ошибка сохранения шаблона' });
  }
});

router.put('/broadcast/templates/:id', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const templateId = parseInt(req.params.id, 10);
  if (!templateId || Number.isNaN(templateId)) {
    return res.status(400).json({ error: 'Некорректный ID шаблона' });
  }

  const name = String(req.body?.name || '').trim();
  const subject = String(req.body?.subject || '').trim();
  const body = String(req.body?.body || '').trim();
  const greeting = String(req.body?.greeting || '').trim();
  const signature = String(req.body?.signature || '').trim();
  const legalFooter = String(req.body?.legal_footer || '').trim();

  if (!name || !subject || !body) {
    return res.status(400).json({ error: 'name, subject и body обязательны' });
  }

  try {
    if (!(await ensureTemplateEditable(req, res, templateId))) return;
    const template = await broadcastService.updateTemplate(templateId, {
      name,
      subject,
      body,
      greeting,
      signature,
      legalFooter
    });
    if (!template) {
      return res.status(404).json({ error: 'Шаблон не найден' });
    }

    res.json({ success: true, template });
  } catch (error) {
    logger.error(`[Messages] Broadcast template ${templateId} update error:`, error);
    res.status(500).json({ error: 'Ошибка обновления шаблона' });
  }
});

router.delete('/broadcast/templates/:id', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const templateId = parseInt(req.params.id, 10);
  if (!templateId || Number.isNaN(templateId)) {
    return res.status(400).json({ error: 'Некорректный ID шаблона' });
  }

  try {
    if (!(await ensureTemplateEditable(req, res, templateId))) return;
    const deleted = await broadcastService.deleteTemplate(templateId);
    if (!deleted) {
      return res.status(404).json({ error: 'Шаблон не найден' });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error(`[Messages] Broadcast template ${templateId} delete error:`, error);
    res.status(500).json({ error: 'Ошибка удаления шаблона' });
  }
});

router.get('/broadcast/history', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const limit = parseInt(req.query.limit, 10) || 20;
    const offset = parseInt(req.query.offset, 10) || 0;
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const idsOnly = req.query.idsOnly === '1'
      || req.query.idsOnly === 'true'
      || req.query.ids_only === '1'
      || req.query.ids_only === 'true';
    const viewerId = req.session?.userId || req.user?.id;
    // own: только свои кампании; global editor — все
    const senderIdFilter = access.access?.dataScope === 'global' ? null : viewerId;
    if (idsOnly) {
      const idsPayload = await broadcastService.getHistoryIds({
        dateFrom,
        dateTo,
        senderId: senderIdFilter
      });
      return res.json({ success: true, ...idsPayload });
    }
    const history = await broadcastService.getHistory({
      limit,
      offset,
      dateFrom,
      dateTo,
      senderId: senderIdFilter
    });
    res.json({ success: true, ...history });
  } catch (error) {
    logger.error('[Messages] Broadcast history error:', error);
    res.status(500).json({ error: 'Ошибка получения истории рассылок' });
  }
});

router.delete('/broadcast/campaigns', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignIds = Array.isArray(req.body?.ids) ? req.body.ids : [];

  if (!campaignIds.length) {
    return res.status(400).json({ error: 'ids обязателен' });
  }

  try {
    const result = await broadcastService.deleteCampaigns(campaignIds, {
      senderId: broadcastSenderFilter(req)
    });
    if (!result.deleted) {
      return res.status(404).json({ error: 'Рассылки не найдены' });
    }

    res.json({ success: true, deleted: result.deleted });
  } catch (error) {
    logger.error('[Messages] Broadcast campaigns delete error:', error);
    res.status(500).json({ error: 'Ошибка удаления рассылок' });
  }
});

router.get('/broadcast/analytics', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  try {
    const campaignIds = broadcastService.parseRecipientIds(
      req.query?.campaignIds || req.query?.campaign_ids
    );
    const recipientIds = campaignIds.length
      ? []
      : broadcastService.parseRecipientIds(req.query?.ids);
    const analytics = await broadcastService.getAnalytics({
      senderId: broadcastSenderFilter(req),
      campaignIds,
      recipientIds
    });
    res.json({ success: true, analytics });
  } catch (error) {
    logger.error('[Messages] Broadcast analytics error:', error);
    res.status(500).json({ error: 'Ошибка получения аналитики рассылок' });
  }
});

router.get('/broadcast/campaigns/:id', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const details = await broadcastService.getCampaignDetails(campaignId);
    if (!details) {
      return res.status(404).json({ error: 'Рассылка не найдена' });
    }

    res.json({ success: true, ...details });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} details error:`, error);
    res.status(500).json({ error: 'Ошибка получения деталей рассылки' });
  }
});

router.post('/broadcast/campaigns', requireAuth, requireBroadcastScoped(), broadcastUpload.array('attachments'), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const senderId = req.user?.id || req.session?.userId;
  if (!senderId) {
    return res.status(401).json({ error: 'Не удалось определить отправителя' });
  }

  const recipientIds = broadcastService.parseRecipientIds(req.body?.recipient_ids);
  const subject = String(req.body?.subject || '').trim();
  const message = String(req.body?.message || '').trim();
  const greeting = String(req.body?.greeting || '').trim();
  const signature = String(req.body?.signature || '').trim();
  const legalFooter = String(req.body?.legal_footer || '').trim();
  const warmupMode = req.body?.warmup_mode === true || req.body?.warmup_mode === 'true';
  const delaySeconds = Number(req.body?.delay_seconds) || 0;
  const maxRecipients = Number(req.body?.max_recipients) || 0;
  const autoPrepare = req.body?.auto_prepare !== false && req.body?.auto_prepare !== 'false';
  const aiPersonalize = req.body?.ai_personalize === true || req.body?.ai_personalize === 'true';
  const scheduleDays = broadcastDraftService.normalizeScheduleDays(
    typeof req.body?.schedule_days === 'string'
      ? (() => { try { return JSON.parse(req.body.schedule_days); } catch { return []; } })()
      : req.body?.schedule_days
  );
  // Часы окна убраны из продукта: всегда круглосуточно в выбранные дни (start === end).
  const scheduleHourStart = 0;
  const scheduleHourEnd = 0;
  const scheduleTimezone = String(req.body?.schedule_timezone || 'Europe/Moscow').trim();
  const channels = broadcastService.normalizeBroadcastChannels(
    typeof req.body?.channels === 'string'
      ? (() => { try { return JSON.parse(req.body.channels); } catch { return req.body.channels; } })()
      : req.body?.channels
  );
  const attachments = req.files || [];

  if (!recipientIds.length) {
    return res.status(400).json({ error: 'recipient_ids обязателен' });
  }

  if (!message) {
    return res.status(400).json({ error: 'message обязателен' });
  }

  if (!channels.length) {
    return res.status(400).json({ error: 'Выберите хотя бы один канал: чат, email или telegram' });
  }

  try {
    const accessResolver = require('../services/accessResolverService');
    const scopedRecipientIds = await accessResolver.filterContactIdsToScope(
      req.viewerAccess,
      recipientIds,
      senderId
    );
    if (!scopedRecipientIds.length) {
      return res.status(403).json({ error: 'Нет получателей в вашем scope контактов' });
    }

    let campaign = await broadcastService.createCampaign({
      senderId,
      subject,
      message,
      greeting,
      signature,
      legalFooter,
      recipientIds: scopedRecipientIds,
      warmupMode,
      delaySeconds,
      maxRecipients,
      attachmentsCount: attachments.length,
      aiPersonalize,
      scheduleDays,
      scheduleHourStart,
      scheduleHourEnd,
      scheduleTimezone,
      channels
    });

    if (attachments.length) {
      await broadcastService.saveCampaignAttachments(campaign.id, attachments);
    }

    let prepareResult = null;
    if (autoPrepare) {
      // Важно: prepare не держим в HTTP-запросе.
      // Иначе браузер/nginx рвут соединение (499), а Ollama продолжает работу впустую.
      const campaignId = campaign.id;
      const useAi = aiPersonalize;
      setImmediate(() => {
        broadcastDraftService.prepareCampaignDrafts({
          campaignId,
          useAi
        }).then((result) => {
          logger.info(
            `[Messages] Broadcast campaign ${campaignId} drafts prepared async: `
            + `${result.prepared}/${result.total}, errors=${result.errors?.length || 0}`
          );
        }).catch(async (error) => {
          logger.error(`[Messages] Broadcast campaign ${campaignId} async prepare failed:`, error);
          try {
            await broadcastService.interruptCampaign({
              campaignId,
              reason: error?.message || 'Ошибка подготовки черновиков'
            });
          } catch (interruptError) {
            logger.error(
              `[Messages] Failed to interrupt campaign ${campaignId} after prepare error:`,
              interruptError
            );
          }
        });
      });
      prepareResult = {
        async: true,
        prepared: 0,
        total: Number(campaign.planned_recipients || recipientIds.length) || 0,
        errors: []
      };
    }

    res.status(201).json({
      success: true,
      campaign,
      prepare: prepareResult
    });
  } catch (error) {
    logger.error('[Messages] Broadcast campaign create error:', error);
    res.status(500).json({ error: 'Ошибка создания рассылки' });
  }
});

router.post('/broadcast/campaigns/:id/prepare', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  const useAi = req.body?.use_ai !== false && req.body?.use_ai !== 'false';
  const wait = req.body?.wait === true || req.body?.wait === 'true';

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    if (!wait) {
      setImmediate(() => {
        broadcastDraftService.prepareCampaignDrafts({
          campaignId,
          useAi
        }).then((result) => {
          logger.info(
            `[Messages] Broadcast campaign ${campaignId} drafts prepared async: `
            + `${result.prepared}/${result.total}, errors=${result.errors?.length || 0}`
          );
        }).catch(async (error) => {
          logger.error(`[Messages] Broadcast campaign ${campaignId} async prepare failed:`, error);
          try {
            await broadcastService.interruptCampaign({
              campaignId,
              reason: error?.message || 'Ошибка подготовки черновиков'
            });
          } catch (interruptError) {
            logger.error(
              `[Messages] Failed to interrupt campaign ${campaignId} after prepare error:`,
              interruptError
            );
          }
        });
      });
      const campaign = await broadcastService.getCampaignById(campaignId);
      return res.json({
        success: true,
        async: true,
        prepare: { async: true },
        campaign
      });
    }

    const result = await broadcastDraftService.prepareCampaignDrafts({
      campaignId,
      useAi
    });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} prepare error:`, error);
    const status = errorStatus(error);
    res.status(status).json({ error: publicErrorMessage(error, 'Ошибка подготовки черновиков', status) });
  }
});

router.get('/broadcast/campaigns/:id/drafts', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const drafts = await broadcastDraftService.listDrafts(campaignId);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, drafts });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} drafts error:`, error);
    res.status(500).json({ error: 'Ошибка получения черновиков' });
  }
});

router.get('/broadcast/campaigns/:id/drafts/:userId', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const userId = parseInt(req.params.userId, 10);
  if (!campaignId || Number.isNaN(campaignId) || !userId || Number.isNaN(userId)) {
    return res.status(400).json({ error: 'Некорректные параметры' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const draft = await broadcastDraftService.getDraft({ campaignId, recipientUserId: userId });
    if (!draft) {
      return res.status(404).json({ error: 'Черновик не найден' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, draft });
  } catch (error) {
    logger.error(`[Messages] Broadcast draft get error:`, error);
    res.status(500).json({ error: 'Ошибка получения черновика' });
  }
});

router.put('/broadcast/campaigns/:id/drafts/:userId', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const userId = parseInt(req.params.userId, 10);
  if (!campaignId || Number.isNaN(campaignId) || !userId || Number.isNaN(userId)) {
    return res.status(400).json({ error: 'Некорректные параметры' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const draft = await broadcastDraftService.updateDraftContent({
      campaignId,
      recipientUserId: userId,
      subject: req.body?.subject,
      body: req.body?.body,
      greeting: req.body?.greeting,
      message: req.body?.message ?? req.body?.message_body,
      signature: req.body?.signature,
      legalFooter: req.body?.legal_footer ?? req.body?.legalFooter
    });
    res.json({ success: true, draft });
  } catch (error) {
    logger.error(`[Messages] Broadcast draft update error:`, error);
    const status = errorStatus(error);
    res.status(status).json({ error: publicErrorMessage(error, 'Ошибка сохранения черновика', status) });
  }
});

router.get('/broadcast/campaigns/:id/status', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const status = await broadcastService.getCampaignProgress(campaignId);
    if (!status) {
      return res.status(404).json({ error: 'Рассылка не найдена' });
    }

    const events = await broadcastService.getCampaignEvents(campaignId, { limit: 20 });
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      ...status,
      events
    });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} status error:`, error);
    res.status(500).json({ error: 'Ошибка получения статуса рассылки' });
  }
});

router.post('/broadcast/campaigns/:id/start', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const actorId = req.user?.id || req.session?.userId;

  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const channels = req.body?.channels != null
      ? broadcastService.normalizeBroadcastChannels(req.body.channels)
      : null;
    const campaign = await broadcastService.startCampaign({ campaignId, actorId, channels });
    broadcastQueueService.enqueue(campaignId);
    res.json({ success: true, campaign });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} start error:`, error);
    const status = errorStatus(error);
    res.status(status).json({ error: 'Не удалось запустить рассылку', details: publicErrorMessage(error, undefined, status) });
  }
});

router.post('/broadcast/campaigns/:id/pause', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const actorId = req.user?.id || req.session?.userId;
  const reason = String(req.body?.reason || '').trim();

  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const campaign = await broadcastService.pauseCampaign({ campaignId, actorId, reason });
    if (!campaign) {
      return res.status(400).json({ error: 'Рассылка не находится в процессе отправки' });
    }

    res.json({ success: true, campaign });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} pause error:`, error);
    res.status(500).json({ error: 'Ошибка паузы рассылки' });
  }
});

router.post('/broadcast/campaigns/:id/resume', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const actorId = req.user?.id || req.session?.userId;

  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const campaign = await broadcastService.startCampaign({ campaignId, actorId });
    broadcastQueueService.enqueue(campaignId);
    res.json({ success: true, campaign });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} resume error:`, error);
    const status = errorStatus(error);
    res.status(status).json({ error: 'Не удалось возобновить рассылку', details: publicErrorMessage(error, undefined, status) });
  }
});

router.post('/broadcast/campaigns/:id/interrupt', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const actorId = req.user?.id || req.session?.userId;
  const reason = String(req.body?.reason || '').trim();

  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;
    const campaign = await broadcastService.interruptCampaign({ campaignId, actorId, reason });
    if (!campaign) {
      return res.status(400).json({ error: 'Рассылку нельзя остановить в текущем статусе' });
    }

    res.json({ success: true, campaign });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} interrupt error:`, error);
    res.status(500).json({ error: 'Ошибка остановки рассылки' });
  }
});

router.get('/broadcast/campaigns/:id/events', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;

    const events = await broadcastService.getCampaignEvents(campaignId, {
      limit: parseInt(req.query.limit, 10) || 50
    });
    res.json({ success: true, events });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} events error:`, error);
    res.status(500).json({ error: 'Ошибка получения событий рассылки' });
  }
});

router.post('/broadcast/campaigns/:id/complete', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  if (!campaignId || Number.isNaN(campaignId)) {
    return res.status(400).json({ error: 'Некорректный ID рассылки' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;

    const campaign = await broadcastService.completeCampaign({
      campaignId,
      skippedCount: req.body?.skipped_count
    });

    res.json({ success: true, campaign });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} complete error:`, error);
    res.status(500).json({ error: 'Ошибка завершения рассылки' });
  }
});

router.post('/broadcast/campaigns/:id/deliveries', requireAuth, requireBroadcastScoped(), async (req, res) => {
  const access = await ensureBroadcastEditorAccess(req, res);
  if (!access.allowed) {
    return;
  }

  const campaignId = parseInt(req.params.id, 10);
  const recipientUserId = parseInt(req.body?.recipient_user_id, 10);
  const errorMessage = String(req.body?.error_message || '').trim();

  if (!campaignId || Number.isNaN(campaignId) || !recipientUserId || Number.isNaN(recipientUserId)) {
    return res.status(400).json({ error: 'recipient_user_id обязателен' });
  }

  try {
    if (!(await loadOwnCampaign(req, res, campaignId))) return;

    await broadcastService.recordDelivery({
      campaignId,
      recipientUserId,
      status: 'error',
      channelResults: req.body?.channel_results || [],
      errorMessage: errorMessage || 'Ошибка отправки'
    });

    res.json({ success: true });
  } catch (error) {
    logger.error(`[Messages] Broadcast campaign ${campaignId} delivery error:`, error);
    res.status(500).json({ error: 'Ошибка записи доставки' });
  }
});

// Массовая рассылка сообщения во все каналы пользователя
router.post('/broadcast', requireAuth, requireBroadcastScoped(), broadcastUpload.array('attachments'), async (req, res) => {
  const accessGate = await ensureBroadcastEditorAccess(req, res);
  if (!accessGate.allowed) {
    return;
  }

  const { content } = req.body;
  const subject = String(req.body.subject || 'Новое сообщение').trim() || 'Новое сообщение';
  const recipientUserId = parseInt(req.body.user_id, 10);
  const campaignId = parseInt(req.body.campaign_id, 10);
  const senderId = req.user?.id || req.session?.userId;
  const attachments = (req.files || []).map(file => ({
    filename: file.originalname,
    content: file.buffer,
    contentType: file.mimetype
  }));

  if (!recipientUserId || Number.isNaN(recipientUserId) || !String(content || '').trim()) {
    return res.status(400).json({ error: 'user_id и content обязательны' });
  }

  if (!senderId) {
    return res.status(401).json({ error: 'Не удалось определить отправителя' });
  }

  const accessResolver = require('../services/accessResolverService');
  const scoped = await accessResolver.filterContactIdsToScope(
    req.viewerAccess,
    [recipientUserId],
    senderId
  );
  if (!scoped.length) {
    return res.status(403).json({ error: 'Получатель вне вашего scope контактов' });
  }

  const encryptionUtils = require('../utils/encryptionUtils');

  try {
    encryptionUtils.getEncryptionKey();
  } catch (keyError) {
    logger.error('[Messages] Broadcast: ключ шифрования недоступен:', keyError);
    return res.status(500).json({
      error: 'Ошибка рассылки',
      details: 'Ключ шифрования недоступен'
    });
  }

  try {
    let campaignChannels = null;
    if (campaignId && !Number.isNaN(campaignId)) {
      const campaign = await loadOwnCampaign(req, res, campaignId);
      if (!campaign) return;
      if (['completed', 'interrupted'].includes(campaign.status)) {
        return res.status(400).json({ error: 'Рассылка уже завершена' });
      }
      campaignChannels = campaign.channels;
    }

    const sendResult = await broadcastSendService.sendToRecipient({
      recipientUserId,
      senderId,
      subject,
      content,
      attachments,
      campaignId: Number.isNaN(campaignId) ? null : campaignId,
      channels: campaignChannels != null
        ? campaignChannels
        : broadcastService.normalizeBroadcastChannels(req.body?.channels)
    });

    if (!sendResult.success) {
      return res.status(sendResult.statusCode || 400).json({
        error: sendResult.error,
        results: sendResult.results || []
      });
    }

    res.json({ success: true, results: sendResult.results });
  } catch (e) {
    logger.error(`[messages.js] Broadcast error for user ${recipientUserId}:`, e);

    if (campaignId && !Number.isNaN(campaignId) && !res.headersSent) {
      try {
        await broadcastService.recordDelivery({
          campaignId,
          recipientUserId,
          status: 'error',
          channelResults: [],
          errorMessage: e.message || 'Ошибка рассылки'
        });
      } catch (recordError) {
        logger.error(`[messages.js] Broadcast delivery record error for user ${recipientUserId}:`, recordError);
      }
    }

    if (!res.headersSent) {
      res.status(500).json({ error: 'Ошибка рассылки' });
    }
  }
});

function maybeChatUpload(req, res, next) {
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('multipart/form-data')) {
    return chatUpload(req, res, (err) => {
      if (err) return next(err);
      return chatMediaRateLimit(req, res, next);
    });
  }
  return next();
}

// POST /api/messages/send - новый эндпоинт для отправки сообщений с проверкой ролей
router.post('/send', requireAuth, maybeChatUpload, async (req, res) => {
  const recipientId = req.body.recipientId;
  let content = req.body.content || req.body.message;
  const messageType = req.body.messageType || 'public';
  const markAsRead = req.body.markAsRead === true || req.body.markAsRead === 'true';
  const files = req.files || [];
  
  if (!recipientId || (!String(content || '').trim() && files.length === 0)) {
    return res.status(400).json({ error: 'recipientId и content обязательны' });
  }
  
  if (!['public', 'private'].includes(messageType)) {
    return res.status(400).json({ error: 'messageType должен быть "public" или "private"' });
  }

  const senderId = req.user.id;
  const senderRole = req.user.role || req.user.userAccessLevel?.level || 'user';
  const isGuestRecipient = typeof recipientId === 'string' && recipientId.startsWith('guest_');

  try {
    if (await chatRoleCapabilitiesService.rejectIfChatCapDenied(
      res,
      senderRole,
      chatRoleCapabilitiesService.payloadFromUpload(req, ['message', 'content'])
    )) {
      return;
    }
    if (isGuestRecipient) {
      if (!hasPermission(senderRole, PERMISSIONS.SEND_TO_USERS)) {
        return res.status(403).json({ error: 'Недостаточно прав для отправки сообщений гостям' });
      }

      if (messageType !== 'public') {
        return res.status(400).json({ error: 'Гостям можно отправлять только публичные сообщения' });
      }

      const guestInternalId = parseInt(recipientId.replace('guest_', ''), 10);
      if (Number.isNaN(guestInternalId)) {
        return res.status(400).json({ error: 'Некорректный формат гостевого идентификатора' });
      }

      const encryptionUtils = require('../utils/encryptionUtils');
      const encryptionKey = encryptionUtils.getEncryptionKey();

      const guestIdentifierResult = await db.getQuery()(
        `WITH decrypted_guest AS (
           SELECT 
             id,
             decrypt_text(identifier_encrypted, $2) AS guest_identifier,
             channel
           FROM unified_guest_messages
           WHERE user_id IS NULL
         )
         SELECT guest_identifier, channel
         FROM decrypted_guest
         GROUP BY guest_identifier, channel
         HAVING MIN(id) = $1
         LIMIT 1`,
        [guestInternalId, encryptionKey]
      );

      if (guestIdentifierResult.rows.length === 0) {
        return res.status(404).json({ error: 'Гостевой контакт не найден' });
      }

      const guestIdentifier = guestIdentifierResult.rows[0].guest_identifier;
      const guestChannel = guestIdentifierResult.rows[0].channel;
      let guestAttachments = [];
      try {
        if (files.length > 0) {
          const prepared = prepareChatAttachment(files[0], req.body.attachment_kind);
          guestAttachments = [prepared];
          if (!String(content || '').trim()) {
            content = prepared.placeholder;
          }
        }
      } catch (prepErr) {
        if (prepErr.code === 'MEDIA_TOO_LARGE') {
          return res.status(413).json(prepErr.payload || mediaTooLargePayload(files[0]?.originalname, files[0]?.size));
        }
        throw prepErr;
      }

      const deliveryMeta = {
        sentBy: 'admin_panel',
        senderId,
        senderRole,
        originalRecipientId: recipientId,
        messageType,
        ...(guestAttachments[0] ? { attachment_kind: guestAttachments[0].kind } : {})
      };

      let deliveryStatus = { success: true };

      try {
        if (guestAttachments.length) {
          logger.info(`[messages/send] Медиа гостю ${guestIdentifier} сохраняем в историю без live-доставки`);
        } else if (guestChannel === 'telegram') {
          const telegramBot = botManager.getBot('telegram');
          if (telegramBot && telegramBot.isInitialized) {
            await telegramBot.getBot().telegram.sendMessage(guestIdentifier, content);
          } else {
            logger.warn('[messages/send] Telegram Bot не инициализирован, сообщение сохранено только в истории');
            deliveryStatus = { success: false, error: 'Telegram bot inactive' };
          }
        } else if (guestChannel === 'email') {
          const emailBot = botManager.getBot('email');
          if (emailBot && emailBot.isInitialized) {
            await emailBot.sendEmail(guestIdentifier, 'Ответ от администратора', content);
          } else {
            logger.warn('[messages/send] Email Bot не инициализирован, сообщение сохранено только в истории');
            deliveryStatus = { success: false, error: 'Email bot inactive' };
          }
        } else {
          logger.info(`[messages/send] Гость ${guestIdentifier} имеет канал ${guestChannel}, внешняя доставка не требуется`);
        }
      } catch (deliveryError) {
        logger.error('[messages/send] Ошибка отправки гостю через внешний канал:', deliveryError);
        deliveryStatus = { success: false, error: deliveryError.message };
      }

      const saveResult = await universalGuestService.saveAiResponse({
        identifier: guestIdentifier,
        channel: guestChannel,
        content,
        metadata: deliveryMeta,
        attachments: guestAttachments
      });

      // saveAiResponse уже шлёт broadcastGuestChatUpdate (web-гость + редакторы)

      return res.json({
        success: true,
        message: {
          id: saveResult.messageId,
          user_id: recipientId,
          sender_id: null,
          sender_type: 'assistant',
          content,
          channel: guestChannel,
          role: 'assistant',
          direction: 'out',
          created_at: saveResult.created_at,
          message_type: 'public',
          metadata: deliveryMeta,
          attachments: guestAttachments[0]
            ? [attachmentMetaFromRow({
              id: saveResult.messageId,
              attachment_filename: guestAttachments[0].filename,
              attachment_mimetype: guestAttachments[0].mimetype,
              attachment_size: guestAttachments[0].size,
              metadata: deliveryMeta
            }, { guest: true })]
            : null
        },
        delivery: deliveryStatus
      });
    }

    // Работа с зарегистрированными пользователями
    let recipientIdNum;
    if (messageType === 'private') {
      // устаревший путь /messages/send?messageType=private — peer из body, не хардкод id=1
      recipientIdNum = parseInt(recipientId, 10);
      if (Number.isNaN(recipientIdNum) || recipientIdNum <= 0) {
        return res.status(400).json({ error: 'recipientId обязателен для private' });
      }
    } else {
      recipientIdNum = parseInt(recipientId, 10);
      if (Number.isNaN(recipientIdNum)) {
        return res.status(400).json({ error: 'recipientId должен быть числом' });
      }
    }

    console.log('[DEBUG] /messages/send: senderId:', senderId, 'senderRole:', senderRole);

    const recipientResult = await db.getQuery()(
      'SELECT id, role FROM users WHERE id = $1',
      [recipientIdNum]
    );

    if (recipientResult.rows.length === 0) {
      return res.status(404).json({ error: 'Получатель не найден' });
    }

    if (await isUserBlocked(recipientIdNum)) {
      return res.status(403).json({ error: 'Пользователь заблокирован. Отправка невозможна.' });
    }

    const recipientRole = recipientResult.rows[0].role;
    console.log('[DEBUG] /messages/send: recipientId:', recipientIdNum, 'recipientRole:', recipientRole);

    const { canSendMessage } = require('/app/shared/permissions');
    const permissionCheck = canSendMessage(senderRole, recipientRole, senderId, recipientIdNum);

    console.log('[DEBUG] /messages/send: canSend:', permissionCheck.canSend, 'senderRole:', senderRole, 'recipientRole:', recipientRole, 'error:', permissionCheck.errorMessage);

    const accessResolver = require('../services/accessResolverService');
    if (
      !permissionCheck.canSend
      && !(hasPermission(senderRole, PERMISSIONS.SEND_TO_USERS) && await accessResolver.canReplyTo(senderId, recipientIdNum))
    ) {
      return res.status(403).json({
        error: hasPermission(senderRole, PERMISSIONS.SEND_TO_USERS)
          ? accessResolver.REPLY_ONLY_MESSAGE
          : (permissionCheck.errorMessage || 'Недостаточно прав для отправки сообщения этому получателю'),
        code: 'REPLY_ONLY'
      });
    }

    const unifiedMessageProcessor = require('../services/unifiedMessageProcessor');
    const { resolveSenderIdentifier } = require('../utils/senderIdentifier');

    const identifier = await resolveSenderIdentifier(senderId);
    if (!identifier) {
      return res.status(403).json({
        error: 'Не найден способ связи аккаунта (email, telegram или кошелёк)'
      });
    }

    const result = await unifiedMessageProcessor.processMessage({
      identifier,
      content,
      channel: 'web',
      attachments: [],
      conversationId: null,
      recipientId: recipientIdNum,
      forcePrivate: messageType === 'private',
      userId: senderId,
      metadata: {
        messageType,
        markAsRead
      }
    });

    // Дублирование на email/Telegram — только сообщения редактора; не редактор — только веб (TZ_CONTACTS_ACCESS_AND_MESSAGING §4.3)
    if (senderRole === ROLES.EDITOR) {
      try {
        const { deliverToContactChannels } = require('../services/outboundChannelDeliveryService');
        await deliverToContactChannels({
          recipientUserId: recipientIdNum,
          content,
          logPrefix: '[messages/send]'
        });
      } catch (deliveryError) {
        logger.warn('[messages/send] Ошибка отправки через внешние каналы (не критично):', deliveryError);
      }
    }

    if (markAsRead) {
      try {
        const lastReadAt = new Date().toISOString();
        await db.getQuery()(
          `INSERT INTO admin_read_messages (admin_id, user_id, last_read_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (admin_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at`,
          [senderId, recipientIdNum, lastReadAt]
        );
      } catch (markError) {
        console.warn('[WARNING] /send mark-read error:', markError);
      }
    }

    res.json({ success: true, message: result });
  } catch (e) {
    console.error('[ERROR] /send:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// POST /api/messages/private/send - отправка приватного сообщения
router.post('/private/send', requireAuth, chatUpload, chatMediaRateLimit, async (req, res) => {
  const recipientId = req.body.recipientId;
  const content = req.body.content || req.body.message || '';
  const senderId = req.user.id;
  const files = req.files || [];
  
  if (!recipientId || (!String(content).trim() && files.length === 0)) {
    return res.status(400).json({ error: 'recipientId и текст или файл обязательны' });
  }
  
  try {
    const senderRole = req.user.role || req.user.userAccessLevel?.level || 'user';

    if (await chatRoleCapabilitiesService.rejectIfChatCapDenied(
      res,
      senderRole,
      chatRoleCapabilitiesService.payloadFromUpload(req, ['content', 'message'])
    )) {
      return;
    }
    
    // Получаем информацию о получателе
    const recipientResult = await db.getQuery()(
      'SELECT id, role FROM users WHERE id = $1',
      [recipientId]
    );
    
    if (recipientResult.rows.length === 0) {
      return res.status(404).json({ error: 'Получатель не найден' });
    }
    
    const recipientRole = recipientResult.rows[0].role;
    
    // Используем централизованную проверку прав
    const { canSendMessage } = require('/app/shared/permissions');
    const permissionCheck = canSendMessage(senderRole, recipientRole, senderId, recipientId);
    const accessResolver = require('../services/accessResolverService');
    
    if (
      !permissionCheck.canSend
      && !(hasPermission(senderRole, PERMISSIONS.SEND_TO_USERS) && await accessResolver.canReplyTo(senderId, recipientId))
    ) {
      return res.status(403).json({ 
        error: hasPermission(senderRole, PERMISSIONS.SEND_TO_USERS)
          ? accessResolver.REPLY_ONLY_MESSAGE
          : (permissionCheck.errorMessage || 'Недостаточно прав для отправки приватного сообщения'),
        code: 'REPLY_ONLY'
      });
    }
    // ✨ Используем unifiedMessageProcessor для унификации
    const unifiedMessageProcessor = require('../services/unifiedMessageProcessor');
    const { resolveSenderIdentifier } = require('../utils/senderIdentifier');

    const identifier = await resolveSenderIdentifier(senderId);
    if (!identifier) {
      return res.status(403).json({
        error: 'Не найден способ связи аккаунта (email, telegram или кошелёк)'
      });
    }

    let attachments = [];
    let messageContent = content;
    try {
      if (files.length > 0) {
        const prepared = prepareChatAttachment(files[0], req.body.attachment_kind);
        attachments = [prepared];
        if (!String(messageContent || '').trim()) {
          messageContent = prepared.placeholder;
        }
      }
    } catch (prepErr) {
      if (prepErr.code === 'MEDIA_TOO_LARGE') {
        return res.status(413).json(prepErr.payload || mediaTooLargePayload(files[0]?.originalname, files[0]?.size));
      }
      throw prepErr;
    }
    
    // Обрабатываем через unifiedMessageProcessor
    // Реальный recipientId + forcePrivate (не подменять на id=1)
    const peerId = parseInt(recipientId, 10);
    if (!Number.isInteger(peerId) || peerId <= 0) {
      return res.status(400).json({ error: 'recipientId должен быть положительным числом' });
    }
    if (peerId === Number(senderId)) {
      return res.status(400).json({ error: 'Нельзя открыть приват с самим собой' });
    }

    const result = await unifiedMessageProcessor.processMessage({
      identifier: identifier,
      content: messageContent,
      channel: 'web',
      attachments,
      conversationId: null,
      recipientId: peerId,
      forcePrivate: true,
      userId: senderId,
      metadata: attachments[0] ? { attachment_kind: attachments[0].kind } : {}
    });


    res.json({ 
      success: true, 
      message: result
    });
    
  } catch (error) {
    console.error('[ERROR] /messages/private/send:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/private/conversations - получить приватные чаты пользователя
router.get('/private/conversations', requireAuth, async (req, res) => {
  const currentUserId = req.user.id;
  console.log('[DEBUG] /messages/private/conversations currentUserId:', currentUserId);
  
  try {
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    // peer_user_id — собеседник для UI (/admin-chat/:id), не host conversations.user_id
    const result = await db.getQuery()(
      `SELECT
         c.id as conversation_id,
         c.user_id as host_user_id,
         peer.user_id as peer_user_id,
         c.title,
         c.updated_at,
         (
           SELECT COUNT(*)::int
           FROM messages m
           WHERE m.conversation_id = c.id AND m.message_type = 'admin_chat'
             AND m.created_at > COALESCE(cp.cleared_at, '-infinity'::timestamp)
         ) as message_count,
         last_msg.content as last_message,
         last_msg.created_at as last_message_at,
         first_msg.sender_id as initiator_id,
         CASE
           WHEN u.first_name_encrypted IS NULL OR u.first_name_encrypted = '' THEN NULL
           ELSE decrypt_text(u.first_name_encrypted, $2)
         END as peer_first_name,
         CASE
           WHEN u.last_name_encrypted IS NULL OR u.last_name_encrypted = '' THEN NULL
           ELSE decrypt_text(u.last_name_encrypted, $2)
         END as peer_last_name
       FROM conversations c
       INNER JOIN conversation_participants cp ON c.id = cp.conversation_id
       LEFT JOIN LATERAL (
         SELECT cp2.user_id
         FROM conversation_participants cp2
         WHERE cp2.conversation_id = c.id AND cp2.user_id <> $1
         ORDER BY cp2.user_id
         LIMIT 1
       ) peer ON true
       LEFT JOIN users u ON u.id = peer.user_id
       LEFT JOIN LATERAL (
         SELECT
           decrypt_text(m.content_encrypted, $2) as content,
           m.created_at
         FROM messages m
         WHERE m.conversation_id = c.id AND m.message_type = 'admin_chat'
           AND m.created_at > COALESCE(cp.cleared_at, '-infinity'::timestamp)
         ORDER BY m.created_at DESC
         LIMIT 1
       ) last_msg ON true
       LEFT JOIN LATERAL (
         SELECT m.sender_id
         FROM messages m
         WHERE m.conversation_id = c.id AND m.message_type = 'admin_chat'
         ORDER BY m.created_at ASC, m.id ASC
         LIMIT 1
       ) first_msg ON true
       WHERE cp.user_id = $1 AND c.conversation_type = 'private'
         AND EXISTS (
           SELECT 1 FROM messages mx
           WHERE mx.conversation_id = c.id AND mx.message_type = 'admin_chat'
             AND mx.created_at > COALESCE(cp.cleared_at, '-infinity'::timestamp)
         )
       ORDER BY COALESCE(last_msg.created_at, c.updated_at) DESC`,
      [currentUserId, encryptionKey]
    );

    const toIso = (value) => {
      if (!value) return null;
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value.toISOString();
      }
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    const conversations = result.rows.map((row) => {
      const peerName = [row.peer_first_name, row.peer_last_name]
        .filter(Boolean)
        .join(' ')
        .trim() || null;
      const preview = String(row.last_message || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
      return {
        conversation_id: row.conversation_id,
        // совместимость: user_id в UI = peer (с кем чат)
        user_id: row.peer_user_id || row.host_user_id,
        peer_user_id: row.peer_user_id,
        host_user_id: row.host_user_id,
        title: row.title,
        peer_name: peerName,
        peer_company: null,
        last_message: preview || null,
        last_message_at: toIso(row.last_message_at) || toIso(row.updated_at),
        updated_at: toIso(row.updated_at),
        message_count: Number(row.message_count) || 0,
        can_delete_for_all: Number(row.initiator_id) === Number(currentUserId)
      };
    });
    
    console.log('[DEBUG] /messages/private/conversations result:', conversations);
    
    res.json({
      success: true,
      conversations
    });
    
  } catch (error) {
    console.error('[ERROR] /messages/private/conversations:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/private/unread-count - получить количество непрочитанных приватных сообщений
router.get('/private/unread-count', requireAuth, async (req, res) => {
  const currentUserId = req.user.id;
  
  try {
    // Подсчитываем непрочитанные приватные сообщения для текущего пользователя
    const result = await db.getQuery()(
      `SELECT COUNT(*) as unread_count
       FROM messages m
       INNER JOIN conversations c ON m.conversation_id = c.id
       INNER JOIN conversation_participants cp ON c.id = cp.conversation_id
       WHERE cp.user_id = $1 
         AND c.conversation_type = 'private'
         AND m.message_type = 'admin_chat'
         AND m.user_id = $1  -- сообщения адресованные текущему пользователю
         AND m.sender_id != $1  -- исключаем собственные сообщения
         AND m.created_at > COALESCE(cp.cleared_at, '-infinity'::timestamp)
         AND NOT EXISTS (
           SELECT 1 FROM admin_read_messages arm 
           WHERE arm.admin_id = $1 
             AND arm.user_id = $1
             AND arm.last_read_at >= m.created_at
         )`,
      [currentUserId]
    );
    
    const unreadCount = parseInt(result.rows[0].unread_count) || 0;
    
    res.json({
      success: true,
      unreadCount: unreadCount
    });
    
  } catch (error) {
    console.error('[ERROR] /messages/private/unread-count:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/inbox/unread-count — непрочитанные входящие: public + admin_chat
router.get('/inbox/unread-count', requireAuth, async (req, res) => {
  try {
    const counts = await require('../services/inboxNoticeService').countUnread(req.user.id);
    res.json({ success: true, ...counts });
  } catch (error) {
    logger.error('[messages/inbox/unread-count] error:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// POST /api/messages/inbox/mark-public-read — открыт чат карточки (peerId) или своя карточка (без peerId)
router.post('/inbox/mark-public-read', requireAuth, async (req, res) => {
  try {
    await require('../services/inboxNoticeService').markPublicRead(req.user.id, req.body?.peerId);
    res.json({ success: true });
  } catch (error) {
    logger.error('[messages/inbox/mark-public-read] error:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// POST /api/messages/private/mark-read - отметить приватные сообщения как прочитанные
router.post('/private/mark-read', requireAuth, async (req, res) => {
  const { conversationId } = req.body;
  const currentUserId = req.user.id;
  
  if (!conversationId) {
    return res.status(400).json({ error: 'conversationId обязателен' });
  }
  
  try {
    // Проверяем, что пользователь является участником этого чата
    const participantCheck = await db.getQuery()(
      'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, currentUserId]
    );
    
    if (participantCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Доступ запрещен' });
    }
    
    // Отмечаем сообщения как прочитанные
    await db.getQuery()(
      `INSERT INTO admin_read_messages (admin_id, user_id, last_read_at)
       VALUES ($1, $1, NOW())
       ON CONFLICT (admin_id, user_id)
       DO UPDATE SET last_read_at = NOW()`,
      [currentUserId]
    );
    
    // Отправляем обновление через WebSocket
    broadcastMessagesUpdate();
    const inboxNotice = require('../services/inboxNoticeService');
    inboxNotice.sendUnreadChanged(currentUserId);
    const { rows: peers } = await db.getQuery()(
      'SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND user_id <> $2',
      [conversationId, currentUserId]
    );
    inboxNotice.sendMessagesRead(peers.map((p) => p.user_id), currentUserId);
    
    res.json({ success: true });
    
  } catch (error) {
    console.error('[ERROR] /messages/private/mark-read:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/private/:conversationId - получить историю приватного чата
router.get('/private/:conversationId', requireAuth, async (req, res) => {
  const conversationId = req.params.conversationId;
  const currentUserId = req.user.id;
  
  try {
    // Проверяем, что пользователь является участником этого чата
    const participantCheck = await db.getQuery()(
      'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, currentUserId]
    );
    
    if (participantCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Доступ запрещен' });
    }
    
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    // Получаем историю сообщений (без скрытых через «Удалить у себя»)
    const result = await db.getQuery()(
      `SELECT 
         m.id,
         m.sender_id,
         m.user_id,
         decrypt_text(m.sender_type_encrypted, $2) as sender_type,
         decrypt_text(m.content_encrypted, $2) as content,
         decrypt_text(m.channel_encrypted, $2) as channel,
         decrypt_text(m.role_encrypted, $2) as role,
         decrypt_text(m.direction_encrypted, $2) as direction,
         m.message_type,
         m.created_at,
         m.attachment_filename,
         m.attachment_mimetype,
         m.attachment_size,
         m.metadata,
         CASE WHEN m.sender_id = $3 AND m.user_id <> $3 THEN EXISTS (
           SELECT 1 FROM admin_read_messages rr
            WHERE rr.admin_id = m.user_id AND rr.user_id = m.user_id AND rr.last_read_at >= m.created_at
         ) END AS recipient_read
       FROM messages m
       WHERE m.conversation_id = $1 AND m.message_type = 'admin_chat'
         AND m.created_at > COALESCE((
           SELECT cp.cleared_at FROM conversation_participants cp
           WHERE cp.conversation_id = $1 AND cp.user_id = $3
         ), '-infinity'::timestamp)
         AND ${messageHideService.notHiddenSql('m', '$3')}
       ORDER BY m.created_at ASC`,
      [conversationId, encryptionKey, currentUserId]
    );

    const privateAttachmentMetas = await attachmentMetasForRows(result.rows, { guest: false });
    const mapped = result.rows.map((row, i) => {
      return {
        ...row,
        attachments: privateAttachmentMetas[i] ? [privateAttachmentMetas[i]] : null
      };
    });
    
    res.json({
      success: true,
      messages: mapped
    });
    
  } catch (error) {
    console.error('[ERROR] /messages/private/:conversationId:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

// DELETE /api/messages/private/:conversationId?scope=me|all — удалить чат у себя / у всех
// «У всех» — только тот, кто написал первое сообщение беседы (conversations.user_id — min(id), не автор).
router.delete('/private/:conversationId', requireAuth, async (req, res) => {
  const conversationId = Number(req.params.conversationId);
  const scope = req.query.scope === 'all' ? 'all' : 'me';
  const currentUserId = req.user.id;

  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return res.status(400).json({ error: 'Некорректный conversationId' });
  }

  try {
    const participantCheck = await db.getQuery()(
      `SELECT 1 FROM conversation_participants cp
       INNER JOIN conversations c ON c.id = cp.conversation_id
       WHERE cp.conversation_id = $1 AND cp.user_id = $2 AND c.conversation_type = 'private'`,
      [conversationId, currentUserId]
    );
    if (participantCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Доступ запрещен' });
    }

    if (scope === 'me') {
      await db.getQuery()(
        `UPDATE conversation_participants SET cleared_at = NOW()
         WHERE conversation_id = $1 AND user_id = $2`,
        [conversationId, currentUserId]
      );
      broadcastMessagesUpdate();
      return res.json({ success: true, scope });
    }

    const { rows: firstRows } = await db.getQuery()(
      `SELECT sender_id FROM messages
       WHERE conversation_id = $1 AND message_type = 'admin_chat'
       ORDER BY created_at ASC, id ASC
       LIMIT 1`,
      [conversationId]
    );
    if (!firstRows.length || Number(firstRows[0].sender_id) !== Number(currentUserId)) {
      return res.status(403).json({ error: 'Удалить у всех может только тот, кто начал переписку' });
    }

    const result = await db.getQuery()(
      `DELETE FROM messages WHERE conversation_id = $1 AND message_type = 'admin_chat'`,
      [conversationId]
    );
    broadcastMessagesUpdate();
    res.json({ success: true, scope, deletedMessages: result.rowCount });
  } catch (error) {
    console.error('[ERROR] DELETE /messages/private/:conversationId:', error);
    res.status(500).json({ error: 'DB error' });
  }
});

/** Чужие беседы видит только редактор (роль editor или доступ ко всем данным) */
async function seesAllConversations(viewerId) {
  const access = await require('../services/accessResolverService').resolveAccess(viewerId);
  return access?.role === ROLES.EDITOR || access?.dataScope === 'global';
}

// GET /api/messages/conversations?userId=123 - получить диалоги пользователя
router.get('/conversations', requireAuth, async (req, res) => {
  const userId = req.query.userId;
  if (!userId) return res.status(400).json({ error: 'userId required' });
  
  try {
    const viewerId = req.user?.id;
    if (!viewerId) return res.status(403).json({ error: 'Доступ запрещен' });
    if (String(userId) !== String(viewerId) && !(await seesAllConversations(viewerId))) {
      return res.status(403).json({ error: 'Доступ запрещен' });
    }
    const result = await db.getQuery()(
      `SELECT DISTINCT c.*
       FROM conversations c
       LEFT JOIN conversation_participants cp ON cp.conversation_id = c.id
       WHERE c.user_id = $1 OR cp.user_id = $1
       ORDER BY c.updated_at DESC, c.created_at DESC`,
      [userId]
    );
    res.json({ success: true, conversations: result.rows });
  } catch (e) {
    logger.error('[messages/conversations] DB error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// GET /api/messages/conversations/:conversationId/messages - сообщения беседы
router.get('/conversations/:conversationId/messages', requireAuth, async (req, res) => {
  const conversationId = req.params.conversationId;
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  const offset = parseInt(req.query.offset, 10) || 0;

  if (!/^\d+$/.test(String(conversationId))) {
    return res.status(400).json({ error: 'conversationId required' });
  }

  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();

  try {
    const viewerId = req.user?.id;
    if (!viewerId) return res.status(403).json({ error: 'Доступ запрещен' });
    const member = await db.getQuery()(
      `SELECT 1 FROM conversations c
        WHERE c.id = $1
          AND (c.user_id = $2
               OR EXISTS (SELECT 1 FROM conversation_participants cp WHERE cp.conversation_id = c.id AND cp.user_id = $2))`,
      [conversationId, viewerId]
    );
    if (!member.rows.length && !(await seesAllConversations(viewerId))) {
      return res.status(403).json({ error: 'Доступ запрещен' });
    }
    const countResult = await db.getQuery()(
      `SELECT COUNT(*) FROM messages m
       WHERE m.conversation_id = $1
         AND ${messageHideService.notHiddenSql('m', '$2')}`,
      [conversationId, viewerId]
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await db.getQuery()(
      `SELECT m.id, m.user_id, m.sender_id, m.conversation_id,
              decrypt_text(m.sender_type_encrypted, $2) as sender_type,
              decrypt_text(m.content_encrypted, $2) as content,
              decrypt_text(m.channel_encrypted, $2) as channel,
              decrypt_text(m.role_encrypted, $2) as role,
              decrypt_text(m.direction_encrypted, $2) as direction,
              m.message_type, m.created_at,
              m.attachment_filename, m.attachment_mimetype, m.attachment_size, m.metadata
       FROM messages m
       WHERE m.conversation_id = $1
         AND ${messageHideService.notHiddenSql('m', '$5')}
       ORDER BY m.created_at ASC
       LIMIT $3 OFFSET $4`,
      [conversationId, encryptionKey, limit, offset, viewerId]
    );

    const conversationAttachmentMetas = await attachmentMetasForRows(result.rows, { guest: false });
    const mapped = result.rows.map((row, i) => {
      return {
        ...row,
        attachments: conversationAttachmentMetas[i] ? [conversationAttachmentMetas[i]] : null
      };
    });

    res.json({
      success: true,
      messages: mapped,
      total,
      limit,
      offset
    });
  } catch (e) {
    logger.error('[messages/conversations/:id/messages] DB error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// POST /api/messages/conversations - создать диалог для пользователя
router.post('/conversations', requireAuth, async (req, res) => {
  const { userId, title } = req.body;
  if (!userId) return res.status(400).json({ error: 'userId required' });
  if (!req.user?.id || String(userId) !== String(req.user.id)) {
    return res.status(403).json({ error: 'Доступ запрещен' });
  }
  
  // Получаем ключ шифрования через унифицированную утилиту
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  
  try {
    const result = await db.getQuery()(
      `INSERT INTO conversations (user_id, title, created_at, updated_at)
       VALUES ($1, $2, NOW(), NOW()) RETURNING *`,
      [userId, title || 'Новый диалог']
    );
    res.json({ success: true, conversation: result.rows[0] });
  } catch (e) {
    logger.error('[messages/conversations] create DB error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// DELETE /api/messages/delete-history/:userId - удалить историю сообщений пользователя (новый API)
router.delete('/delete-history/:userId', requireAuth, requirePermission(PERMISSIONS.DELETE_MESSAGES), async (req, res) => {
  const userId = req.params.userId;
  if (!userId) {
    return res.status(400).json({ error: 'userId required' });
  }
  
  try {
    // Проверяем права администратора
    if (!req.user || !req.user.userAccessLevel?.hasAccess) {
      return res.status(403).json({ error: 'Only administrators can delete message history' });
    }
    
    // Удаляем все сообщения пользователя
    const result = await db.getQuery()(
      'DELETE FROM messages WHERE user_id = $1 RETURNING id',
      [userId]
    );
    
    res.json({ 
      success: true, 
      deletedCount: result.rows.length,
      message: `Deleted ${result.rows.length} messages for user ${userId}`
    });
  } catch (e) {
    console.error('[ERROR] /delete-history/:userId:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// POST /api/messages/:id/hide-for-me — скрыть сообщение только у текущего пользователя
router.post('/:id/hide-for-me', requireAuth, async (req, res) => {
  try {
    const result = await messageHideService.hideForMe(req.user?.id, req.params.id);
    res.json({ success: true, ...result });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) logger.error('[messages/hide-for-me]', error);
    res.status(status).json({
      success: false,
      error: publicErrorMessage(error, 'Не удалось скрыть сообщение', status),
    });
  }
});

// DELETE /api/messages/history/:userId - удалить историю сообщений пользователя
// Удаление истории сообщений пользователя
router.delete('/history/:userId', requireAuth, requirePermission(PERMISSIONS.DELETE_MESSAGES), async (req, res) => {
  const userId = req.params.userId;
  if (!userId) {
    return res.status(400).json({ error: 'userId required' });
  }
  
  try {
    // Проверяем права администратора
    if (!req.user || !req.user.userAccessLevel?.hasAccess) {
      return res.status(403).json({ error: 'Only administrators can delete message history' });
    }
    
    // Удаляем все сообщения пользователя
    const result = await db.getQuery()(
      'DELETE FROM messages WHERE user_id = $1 RETURNING id',
      [userId]
    );
    
    // Удаляем хеши дедупликации для этого пользователя
    const dedupResult = await db.getQuery()(
      'DELETE FROM message_deduplication WHERE user_id = $1 RETURNING id',
      [userId]
    );
    
    // Удаляем беседы пользователя (если есть)
    const conversationResult = await db.getQuery()(
      'DELETE FROM conversations WHERE user_id = $1 RETURNING id',
      [userId]
    );
    
    console.log(`[messages.js] Deleted ${result.rowCount} messages, ${dedupResult.rowCount} deduplication hashes, and ${conversationResult.rowCount} conversations for user ${userId}`);
    
    // Отправляем обновление через WebSocket
    broadcastMessagesUpdate();
    
    res.json({ 
      success: true, 
      deletedMessages: result.rowCount,
      deletedConversations: conversationResult.rowCount
    });
  } catch (e) {
    console.error('[ERROR] /history/:userId:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

module.exports = router; 