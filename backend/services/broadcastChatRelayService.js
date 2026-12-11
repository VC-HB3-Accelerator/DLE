/**
 * Зеркало рассылки в public-чат + ответы по Message-ID / TG reply.
 * ТЗ: ТЗ/новые/TZ_BROADCAST_CHAT_MIRROR_AND_REPLY.ru.md
 * Матчинг ответов на рассылку без unified AI-path.
 */

const crypto = require('crypto');
const db = require('../db');
const logger = require('../utils/logger');
const conversationService = require('./conversationService');
const { isAutoSubmitted, stripQuotedEmail } = require('../utils/emailNoReplyFilter');
const { broadcastMessagesUpdate } = require('../wsHub');

const TEXT_MAX = 10000;
const NO_AUTOREPLY_HEADERS = { 'X-Auto-Response-Suppress': 'OOF, AutoReply' };

const QUOTE_MARKERS = [
  /\n[^\n]{0,200}<[^<>\s]+@[^<>\s]+>\s*:\s*\n/,
  /\n[^\n]{0,200}<\s*\n[^\n]*@[^\n]*>\s*:\s*\n/,
  /\n[^\n]{0,200}(написал|написала|написал\(а\)|пишет)\s*:\s*\n/i,
  /\nОт:\s.+\n(Дата|Кому|Тема):/i
];

const normId = (v) => String(v || '').trim().replace(/^<|>$/g, '').trim().toLowerCase();

function emailRefs(parsed) {
  const refs = [];
  for (const v of [parsed?.inReplyTo, parsed?.references]) {
    const list = Array.isArray(v) ? v : String(v || '').split(/\s+/);
    for (const x of list) {
      const id = normId(x);
      if (id) refs.push(id);
    }
  }
  return refs;
}

function cutQuote(text) {
  let s = `\n${String(text || '').replace(/\r\n/g, '\n')}\n`;
  for (const re of QUOTE_MARKERS) {
    const i = s.search(re);
    if (i >= 0) s = s.slice(0, i);
  }
  return stripQuotedEmail(s).slice(0, TEXT_MAX);
}

function htmlToText(html) {
  return String(html || '')
    .split(/<blockquote|class="gmail_quote|id="divRplyFwdMsg/i)[0]
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

async function ensureRelaySchema() {
  await db.getQuery()(`
    CREATE TABLE IF NOT EXISTS broadcast_relay_messages (
      id SERIAL PRIMARY KEY,
      channel VARCHAR(16) NOT NULL CHECK (channel IN ('email', 'telegram')),
      external_id TEXT NOT NULL,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      campaign_id INTEGER REFERENCES broadcast_campaigns(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (channel, external_id)
    )
  `);
}

async function remember(channel, externalId, {
  conversationId,
  recipientId,
  senderId,
  campaignId = null
}) {
  const ext = normId(externalId) || String(externalId || '').trim();
  if (!ext || !conversationId || !recipientId) return;
  try {
    await ensureRelaySchema();
    await db.getQuery()(
      `INSERT INTO broadcast_relay_messages
         (channel, external_id, conversation_id, recipient_id, sender_id, campaign_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (channel, external_id) DO UPDATE SET
         conversation_id = EXCLUDED.conversation_id,
         recipient_id = EXCLUDED.recipient_id,
         sender_id = EXCLUDED.sender_id,
         campaign_id = COALESCE(EXCLUDED.campaign_id, broadcast_relay_messages.campaign_id)`,
      [
        channel,
        ext,
        Number(conversationId),
        Number(recipientId),
        senderId ? Number(senderId) : null,
        campaignId ? Number(campaignId) : null
      ]
    );
  } catch (e) {
    logger.error(`[broadcastChatRelay] remember ${channel} ${ext}: ${e.message}`);
  }
}

async function findRelayed(channel, externalIds, preferId = '') {
  const ids = [...new Set(externalIds.map(normId).filter(Boolean))];
  if (!ids.length) return null;
  try {
    await ensureRelaySchema();
  } catch (_) {
    return null;
  }
  const { rows } = await db.getQuery()(
    `SELECT conversation_id, recipient_id, sender_id, campaign_id
       FROM broadcast_relay_messages
      WHERE channel = $1 AND lower(external_id) = ANY($2::text[])
      ORDER BY (lower(external_id) = $3) DESC, created_at DESC
      LIMIT 1`,
    [channel, ids, normId(preferId)]
  );
  return rows[0] || null;
}

async function findExistingMirror({ senderId, recipientUserId, campaignId }) {
  if (!campaignId) return null;
  const { rows } = await db.getQuery()(
    `SELECT id, conversation_id
       FROM messages
      WHERE message_type = 'public'
        AND sender_id = $1
        AND user_id = $2
        AND (metadata->>'broadcast_campaign_id') = $3
        AND COALESCE(metadata->>'broadcast_reply', 'false') NOT IN ('true', '1')
      ORDER BY created_at ASC
      LIMIT 1`,
    [Number(senderId), Number(recipientUserId), String(campaignId)]
  );
  return rows[0] || null;
}

/**
 * Текст пузыря в чате: тема + полное тело письма (greeting/body/signature/legal).
 * Subject в SMTP отдельно — в ленте показываем явно.
 */
function formatChatMirrorContent({ subject = '', body = '' } = {}) {
  const text = String(body || '').trim();
  const subj = String(subject || '').trim();
  if (!text && !subj) return '';
  if (!subj) return text;
  if (!text) return `Тема: ${subj}`;
  return `Тема: ${subj}\n\n${text}`;
}

async function updateMirrorContent({ messageId, content, encryptionKey = null, sentAt = null }) {
  const encryptionUtils = require('../utils/encryptionUtils');
  const key = encryptionKey || encryptionUtils.getEncryptionKey();
  const text = String(content || '').trim();
  const id = Number(messageId);
  if (!text || !Number.isInteger(id) || id <= 0) {
    return { updated: false };
  }
  const params = [text, key, id];
  let sql = `UPDATE messages
     SET content_encrypted = encrypt_text($1, $2)`;
  if (sentAt) {
    sql += `, created_at = $4::timestamptz`;
    params.push(sentAt);
  }
  sql += ` WHERE id = $3 RETURNING id`;
  const { rows } = await db.getQuery()(sql, params);
  return { updated: Boolean(rows[0]) };
}

/**
 * Одна public-запись на sendToRecipient. channel = web | email | telegram.
 * @returns {Promise<{ conversationId: number|null, messageId: number|null, created: boolean }>}
 */
async function mirrorOutbound({
  senderId,
  recipientUserId,
  content,
  channel,
  campaignId = null,
  encryptionKey = null
}) {
  const encryptionUtils = require('../utils/encryptionUtils');
  const key = encryptionKey || encryptionUtils.getEncryptionKey();
  const text = String(content || '').trim();
  if (!text || !senderId || !recipientUserId) {
    return { conversationId: null, messageId: null, created: false };
  }

  const existing = await findExistingMirror({ senderId, recipientUserId, campaignId });
  if (existing) {
    return {
      conversationId: Number(existing.conversation_id) || null,
      messageId: Number(existing.id) || null,
      created: false
    };
  }

  const conversation = await conversationService.getOrCreatePublicConversation(
    senderId,
    recipientUserId
  );
  const metadata = campaignId
    ? { broadcast_campaign_id: Number(campaignId) }
    : {};
  const { rows } = await db.getQuery()(
    `INSERT INTO messages (
      conversation_id, sender_id,
      sender_type_encrypted, content_encrypted, channel_encrypted,
      role_encrypted, direction_encrypted, message_type, user_id, role, direction, metadata, created_at
    ) VALUES (
      $1, $2,
      encrypt_text('editor', $7),
      encrypt_text($3, $7),
      encrypt_text($4, $7),
      encrypt_text('user', $7),
      encrypt_text('outgoing', $7),
      'public', $5, 'user', 'outgoing', $6::jsonb, NOW()
    ) RETURNING id`,
    [
      conversation.id,
      Number(senderId),
      text,
      channel,
      Number(recipientUserId),
      JSON.stringify(metadata),
      key
    ]
  );
  const messageId = rows[0]?.id || null;

  return {
    conversationId: conversation.id,
    messageId,
    created: Boolean(messageId)
  };
}

function buildOutboundMessageId(domainHint = 'b2-b4.com') {
  const domain = String(domainHint || 'b2-b4.com').replace(/[^a-zA-Z0-9.-]/g, '') || 'b2-b4.com';
  return `broadcast.${crypto.randomBytes(12).toString('hex')}@${domain}`;
}

/**
 * Входящий email-ответ на рассылку. handled:true — не отдавать в unified AI.
 */
async function handleEmailReply(parsed) {
  const fromEmail = String(parsed?.from?.value?.[0]?.address || '').trim().toLowerCase();
  if (!fromEmail.includes('@')) return { handled: false };

  const refs = emailRefs(parsed);
  if (!refs.length) return { handled: false };

  const row = await findRelayed('email', refs, normId(parsed.inReplyTo));
  if (!row) return { handled: false };

  if (isAutoSubmitted(parsed)) {
    return { handled: true, reason: 'auto-submitted' };
  }

  const identityService = require('./identity-service');
  const user = await identityService.findUserByIdentity('email', fromEmail);
  if (!user || Number(user.id) !== Number(row.recipient_id)) {
    logger.warn(
      `[broadcastChatRelay] email reply from non-recipient ${fromEmail}, campaign=${row.campaign_id}`
    );
    return { handled: false };
  }

  const { shouldSkipNoReplyEmail } = require('../utils/emailNoReplyFilter');
  const noReply = shouldSkipNoReplyEmail(parsed);
  if (noReply.skip) {
    return { handled: true, reason: noReply.reason };
  }

  const text = cutQuote(parsed.text || htmlToText(parsed.html));
  if (!text) {
    return { handled: true, reason: 'empty-after-quote' };
  }

  const encryptionUtils = require('../utils/encryptionUtils');
  const key = encryptionUtils.getEncryptionKey();
  const editorId = Number(row.sender_id);
  const contactId = Number(row.recipient_id);
  const conversationId = Number(row.conversation_id);
  if (!editorId || !contactId || !conversationId) {
    return { handled: false };
  }

  const metadata = {
    broadcast_reply: true,
    broadcast_campaign_id: row.campaign_id ? Number(row.campaign_id) : null
  };

  await db.getQuery()(
    `INSERT INTO messages (
      conversation_id,
      sender_id,
      sender_type_encrypted,
      content_encrypted,
      channel_encrypted,
      role_encrypted,
      direction_encrypted,
      message_type,
      user_id,
      role,
      direction,
      metadata,
      created_at
    ) VALUES (
      $1, $2,
      encrypt_text($3, $10),
      encrypt_text($4, $10),
      encrypt_text($5, $10),
      encrypt_text($6, $10),
      encrypt_text($7, $10),
      'public',
      $8,
      'user',
      'incoming',
      $9::jsonb,
      NOW()
    )`,
    [
      conversationId,
      contactId,
      'user',
      text,
      'email',
      'user',
      'incoming',
      editorId,
      JSON.stringify(metadata),
      key
    ]
  );

  try {
    broadcastMessagesUpdate({ conversationId, userId: contactId });
  } catch (e) {
    logger.warn(`[broadcastChatRelay] WS: ${e.message}`);
  }

  logger.info(
    `[broadcastChatRelay] email reply user=${contactId} campaign=${row.campaign_id} conversation=${conversationId}`
  );
  return { handled: true, status: 'saved' };
}

/**
 * TG reply на наше сообщение рассылки. true — обработано, ИИ не звать.
 */
async function handleTelegramReply(ctx, messageData) {
  void messageData;
  const replyTo = ctx.message?.reply_to_message;
  if (!replyTo?.message_id || ctx.chat?.id == null) return false;

  const row = await findRelayed('telegram', [`${ctx.chat.id}:${replyTo.message_id}`]);
  if (!row) return false;

  const telegramId = String(ctx.from?.id || '');
  const user = await require('./identity-service').findUserByIdentity('telegram', telegramId);
  if (!user || Number(user.id) !== Number(row.recipient_id)) return false;

  const text = String(ctx.message.text || ctx.message.caption || '').trim().slice(0, TEXT_MAX);
  if (!text) {
    await ctx.reply('Пустое сообщение — не сохранено.');
    return true;
  }

  const encryptionUtils = require('../utils/encryptionUtils');
  const key = encryptionUtils.getEncryptionKey();
  const editorId = Number(row.sender_id);
  const contactId = Number(row.recipient_id);
  const conversationId = Number(row.conversation_id);

  await db.getQuery()(
    `INSERT INTO messages (
      conversation_id, sender_id,
      sender_type_encrypted, content_encrypted, channel_encrypted,
      role_encrypted, direction_encrypted, message_type, user_id, role, direction, metadata, created_at
    ) VALUES (
      $1, $2,
      encrypt_text('user', $6),
      encrypt_text($3, $6),
      encrypt_text('telegram', $6),
      encrypt_text('user', $6),
      encrypt_text('incoming', $6),
      'public', $4, 'user', 'incoming', $5::jsonb, NOW()
    )`,
    [
      conversationId,
      contactId,
      text,
      editorId,
      JSON.stringify({
        broadcast_reply: true,
        broadcast_campaign_id: row.campaign_id ? Number(row.campaign_id) : null
      }),
      key
    ]
  );

  try {
    broadcastMessagesUpdate({ conversationId, userId: contactId });
  } catch (_) {
    /* ignore */
  }

  await ctx.reply('Сообщение сохранено в беседе на B2-B4.');
  return true;
}

module.exports = {
  NO_AUTOREPLY_HEADERS,
  mirrorOutbound,
  remember,
  findRelayed,
  findExistingMirror,
  formatChatMirrorContent,
  updateMirrorContent,
  buildOutboundMessageId,
  handleEmailReply,
  handleTelegramReply,
  ensureRelaySchema,
  normId,
  cutQuote
};
