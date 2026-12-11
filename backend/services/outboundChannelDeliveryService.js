/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Дублирование сообщения редактора на email / Telegram контакта
 * (после записи в веб-чат). Ошибки канала не откатывают историю.
 */

'use strict';

const db = require('../db');
const logger = require('../utils/logger');
const botManager = require('./botManager');
const encryptionUtils = require('../utils/encryptionUtils');

const FRONTEND_URL = process.env.FRONTEND_URL || 'https://ru.hb3-accelerator.com';

function addAuthParamsToLinks(text, telegramId, email) {
  if (!text) return text;

  const params = {};
  if (telegramId) params.telegramId = telegramId;
  if (email) params.email = email;
  if (Object.keys(params).length === 0) return text;

  const addParamsToUrl = (urlString, baseUrl = null) => {
    try {
      const url = baseUrl ? new URL(urlString, baseUrl) : new URL(urlString);
      const pathname = url.pathname;
      if (!pathname.match(/^\/content\/page\/\d+$/) && !pathname.match(/^\/public\/page\/\d+$/)) {
        return urlString;
      }
      if (url.searchParams.has('telegramId') || url.searchParams.has('email')) {
        return urlString;
      }
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.set(key, value);
      });
      return url.toString();
    } catch {
      return urlString;
    }
  };

  let out = String(text);
  out = out.replace(/<a\s+([^>]*?)href=["']([^"']*)["']([^>]*)>/gi, (match, beforeAttrs, url, afterAttrs) => {
    if (!url) return match;
    const newUrl = addParamsToUrl(url, FRONTEND_URL);
    if (newUrl === url) return match;
    return `<a ${beforeAttrs || ''}href="${newUrl}"${afterAttrs || ''}>`;
  });

  const fullUrlPattern = /https?:\/\/[^\s<>"']+?(?:\/content\/page\/\d+|\/public\/page\/\d+)[^\s<>"']*/gi;
  out = out.replace(fullUrlPattern, (match, offset) => {
    const beforeMatch = out.substring(0, offset);
    const lastOpenTag = beforeMatch.lastIndexOf('<a');
    const lastCloseTag = beforeMatch.lastIndexOf('</a>');
    if (lastOpenTag > lastCloseTag) return match;
    const newUrl = addParamsToUrl(match);
    return newUrl === match ? match : newUrl;
  });

  const relativePathPattern = /\/content\/page\/\d+[^\s<>"']*|\/public\/page\/\d+[^\s<>"']*/g;
  out = out.replace(relativePathPattern, (match, offset) => {
    if (offset > 0 && out.substring(Math.max(0, offset - 7), offset).match(/https?:\/\//i)) {
      return match;
    }
    const beforeMatch = out.substring(0, offset);
    const lastOpenTag = beforeMatch.lastIndexOf('<a');
    const lastCloseTag = beforeMatch.lastIndexOf('</a>');
    if (lastOpenTag > lastCloseTag) return match;
    const newUrl = addParamsToUrl(match, FRONTEND_URL);
    return newUrl === match ? match : newUrl;
  });

  return out;
}

function pickIdentity(rows, provider) {
  const list = (rows || []).filter((r) => r.provider === provider && r.provider_id);
  if (!list.length) return null;
  return list.find((r) => r.is_primary) || list[0];
}

/**
 * @param {{ recipientUserId: number, content: string, logPrefix?: string }} opts
 * @returns {Promise<{ telegram: string, email: string }>}
 */
async function deliverToContactChannels({
  recipientUserId,
  content,
  logPrefix = '[outboundChannels]'
} = {}) {
  const status = { telegram: 'skipped', email: 'skipped' };
  const recipientIdNum = Number(recipientUserId);
  const text = String(content || '').trim();
  if (!Number.isInteger(recipientIdNum) || recipientIdNum <= 0 || !text) {
    return status;
  }

  try {
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const { rows: identities } = await db.getQuery()(
      `SELECT decrypt_text(provider_encrypted, $2) AS provider,
              decrypt_text(provider_id_encrypted, $2) AS provider_id,
              COALESCE(is_primary, false) AS is_primary
       FROM user_identities
       WHERE user_id = $1
         AND decrypt_text(provider_encrypted, $2) IN ('email', 'telegram')
       ORDER BY is_primary DESC, id ASC`,
      [recipientIdNum, encryptionKey]
    );

    const telegramIdentity = pickIdentity(identities, 'telegram');
    if (telegramIdentity?.provider_id) {
      try {
        const telegramBot = botManager.getBot('telegram');
        if (telegramBot && telegramBot.isInitialized) {
          const contentWithLinks = addAuthParamsToLinks(text, telegramIdentity.provider_id, null);
          await telegramBot.getBot().telegram.sendMessage(telegramIdentity.provider_id, contentWithLinks);
          status.telegram = 'sent';
          logger.info(`${logPrefix} Telegram → user ${recipientIdNum}`);
        } else {
          status.telegram = 'bot_inactive';
          logger.warn(`${logPrefix} Telegram bot inactive, user ${recipientIdNum}`);
        }
      } catch (telegramError) {
        status.telegram = 'error';
        logger.error(`${logPrefix} Telegram error user ${recipientIdNum}:`, telegramError);
      }
    }

    const emailIdentity = pickIdentity(identities, 'email');
    if (emailIdentity?.provider_id) {
      try {
        const emailBot = botManager.getBot('email');
        if (emailBot && emailBot.isInitialized) {
          const contentWithLinks = addAuthParamsToLinks(text, null, emailIdentity.provider_id);
          const isHtml = /<[a-z][\s\S]*>/i.test(contentWithLinks);
          const subject = 'Новое сообщение от компании B2-B4.COM';
          if (isHtml) {
            const textVersion = contentWithLinks.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
            await emailBot.sendEmailWithHtml(
              emailIdentity.provider_id,
              subject,
              textVersion,
              contentWithLinks
            );
          } else {
            await emailBot.sendEmail(emailIdentity.provider_id, subject, contentWithLinks);
          }
          status.email = 'sent';
          logger.info(`${logPrefix} Email → user ${recipientIdNum}`);
        } else {
          status.email = 'bot_inactive';
          logger.warn(`${logPrefix} Email bot inactive, user ${recipientIdNum}`);
        }
      } catch (emailError) {
        status.email = 'error';
        logger.error(`${logPrefix} Email error user ${recipientIdNum}:`, emailError);
      }
    }
  } catch (deliveryError) {
    logger.warn(`${logPrefix} delivery failed (non-critical):`, deliveryError);
  }

  return status;
}

module.exports = {
  deliverToContactChannels,
  addAuthParamsToLinks,
};
