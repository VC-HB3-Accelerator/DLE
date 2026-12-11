/**
 * Fan-out уведомлений о событиях веб-чата.
 * Уведомления не содержат текст сообщения и не заменяют доставку сообщений редактора.
 */

'use strict';

const db = require('../db');
const logger = require('../utils/logger');
const botManager = require('./botManager');
const identityService = require('./identity-service');
const accessResolver = require('./accessResolverService');
const roleNotificationCaps = require('./roleNotificationCapabilitiesService');

const FRONTEND_URL = String(process.env.FRONTEND_URL || 'https://b2-b4.com').replace(/\/$/, '');
const MESSAGE_THROTTLE_MINUTES = 15;
const EMAIL_HEADERS = {
  'X-Auto-Response-Suppress': 'OOF, AutoReply',
  'X-B2B4-Notification': '1',
};

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function validUserId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function claimSlot({ notificationKey, userId, channel, throttleMinutes = 0 }) {
  const params = [notificationKey, userId, channel];
  const conflictClause = throttleMinutes > 0
    ? `DO UPDATE SET last_sent_at = NOW()
         WHERE chat_event_notifications.last_sent_at
               < NOW() - ($4 || ' minutes')::interval`
    : 'DO NOTHING';
  if (throttleMinutes > 0) params.push(String(throttleMinutes));
  const { rows } = await db.getQuery()(
    `INSERT INTO chat_event_notifications
       (notification_key, user_id, channel, last_sent_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (notification_key, user_id, channel) ${conflictClause}
     RETURNING 1`,
    params,
  );
  return rows.length > 0;
}

async function createOpenUrl(recipientId, redirect) {
  const safeRedirect = String(redirect || '/personal-messages');
  try {
    return await require('./loginLinkService').create(recipientId, safeRedirect);
  } catch (error) {
    logger.warn(`[chatEventNotify] login link user=${recipientId}: ${error.message}`);
    return `${FRONTEND_URL}${safeRedirect.startsWith('/') ? safeRedirect : `/${safeRedirect}`}`;
  }
}

function buildMessage({ eventKey, callLabel, occurredAt, url }) {
  if (eventKey === 'call_event') {
    const eventLine = `Событие звонка: ${String(callLabel || 'обновление звонка')}.`;
    const timeLine = occurredAt
      ? `Время: ${new Date(occurredAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} (МСК).`
      : null;
    return {
      subject: 'Событие звонка в B2-B4.COM',
      lines: [eventLine, timeLine, `Открыть звонки: ${url}`].filter(Boolean),
      button: 'Открыть звонки',
    };
  }
  return {
    subject: 'Новое сообщение в B2-B4.COM',
    lines: ['У вас новое сообщение в B2-B4.COM.', `Открыть веб-чат: ${url}`],
    button: 'Открыть веб-чат',
  };
}

async function sendEmail({ recipientId, email, message, notificationKey, throttleMinutes }) {
  const emailBot = botManager.getBot('email');
  if (!emailBot?.sendEmail) return 'bot_inactive';
  if (!(await claimSlot({
    notificationKey,
    userId: recipientId,
    channel: 'email',
    throttleMinutes,
  }))) return 'throttled';

  const text = message.lines.join('\n\n');
  const intro = message.lines.slice(0, -1).map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  const url = message.lines.at(-1).replace(/^[^:]+:\s*/, '');
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
    ${intro}
    <p style="margin:20px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#409eff;color:#fff;padding:10px 20px;text-decoration:none;border-radius:5px;">${escapeHtml(message.button)}</a></p>
    <p style="font-size:13px;color:#888;">Текст сообщения в уведомление не включён.</p>
  </div>`;
  await emailBot.sendEmail(email, message.subject, text, [], { html, headers: EMAIL_HEADERS });
  return 'sent';
}

async function sendTelegram({ recipientId, telegramId, message, notificationKey, throttleMinutes }) {
  const telegramBot = botManager.getBot('telegram');
  if (!telegramBot?.isInitialized || !telegramBot.getBot?.()) return 'bot_inactive';
  if (!(await claimSlot({
    notificationKey,
    userId: recipientId,
    channel: 'telegram',
    throttleMinutes,
  }))) return 'throttled';

  await telegramBot.getBot().telegram.sendMessage(telegramId, message.lines.join('\n\n'));
  return 'sent';
}

async function notifyChatEvent({
  eventKey,
  recipientUserId,
  actorUserId = null,
  conversationId = null,
  sourceChannel = 'web',
  redirect = null,
  notificationKey = null,
  callLabel = null,
  occurredAt = null,
  suppressChannels = [],
} = {}) {
  const recipientId = validUserId(recipientUserId);
  const actorId = validUserId(actorUserId);
  if (!recipientId || recipientId === actorId || !['new_message', 'call_event'].includes(eventKey)) {
    return { web: 'skipped', email: 'skipped', telegram: 'skipped' };
  }

  const { rows } = await db.getQuery()(
    `SELECT id, role, is_blocked, COALESCE(notify_messages_email, true) AS notify_messages_email,
            (SELECT role FROM users WHERE id = $2) AS actor_role
       FROM users
      WHERE id = $1`,
    [recipientId, actorId],
  );
  const recipient = rows[0];
  if (!recipient || recipient.is_blocked) {
    return { web: 'skipped', email: 'skipped', telegram: 'skipped' };
  }
  // Полный текст сообщения редактора доставляет outboundChannelDeliveryService.
  if (eventKey === 'new_message' && String(recipient.actor_role) === 'editor') {
    return { web: 'existing', email: 'editor_delivery', telegram: 'editor_delivery' };
  }

  const access = await accessResolver.resolveAccess(recipientId);
  const role = access?.role || recipient.role || 'user';
  const result = { web: 'existing', email: 'skipped', telegram: 'skipped' };
  const source = String(sourceChannel || 'web').toLowerCase();
  const suppressed = new Set((suppressChannels || []).map((channel) => String(channel).toLowerCase()));
  const baseKey = notificationKey
    || (eventKey === 'new_message'
      ? `message:${Number(conversationId) || 0}`
      : `call:${Number(conversationId) || 0}:${String(callLabel || 'event')}`);
  const throttleMinutes = eventKey === 'new_message' ? MESSAGE_THROTTLE_MINUTES : 0;
  const finalRedirect = redirect
    || (eventKey === 'call_event'
      ? '/personal-calls'
      : `/contacts/${actorId || recipientId}`);
  const url = await createOpenUrl(recipientId, finalRedirect);
  const message = buildMessage({ eventKey, callLabel, occurredAt, url });

  if (
    source !== 'email'
    && !suppressed.has('email')
    && recipient.notify_messages_email
    && await roleNotificationCaps.roleAllowsNotification(role, eventKey, 'email')
  ) {
    const email = await identityService.getPrimaryIdentityValue(recipientId, 'email');
    if (email?.includes('@')) {
      try {
        result.email = await sendEmail({
          recipientId,
          email,
          message,
          notificationKey: baseKey,
          throttleMinutes,
        });
      } catch (error) {
        result.email = 'error';
        logger.error(`[chatEventNotify] email user=${recipientId}: ${error.message}`);
      }
    } else {
      result.email = 'no_identity';
    }
  }

  if (
    source !== 'telegram'
    && !suppressed.has('telegram')
    && await roleNotificationCaps.roleAllowsNotification(role, eventKey, 'telegram')
  ) {
    const telegramId = await identityService.getPrimaryIdentityValue(recipientId, 'telegram');
    if (telegramId) {
      try {
        result.telegram = await sendTelegram({
          recipientId,
          telegramId,
          message,
          notificationKey: baseKey,
          throttleMinutes,
        });
      } catch (error) {
        result.telegram = 'error';
        logger.error(`[chatEventNotify] telegram user=${recipientId}: ${error.message}`);
      }
    } else {
      result.telegram = 'no_identity';
    }
  }

  logger.info(`[chatEventNotify] event=${eventKey} user=${recipientId} role=${role} result=${JSON.stringify(result)}`);
  return result;
}

function notifyChatEventInBackground(params) {
  setImmediate(() => {
    notifyChatEvent(params).catch((error) => {
      logger.error(`[chatEventNotify] background event=${params?.eventKey}: ${error.message}`);
    });
  });
}

module.exports = {
  notifyChatEvent,
  notifyChatEventInBackground,
};
