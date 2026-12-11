/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Чтения ОС для ведущего: своя медиатека, модели фото/видео ключа, предпросмотр персонального письма.
 * Ничего не пишут и не отправляют.
 */

const ownerGuard = require('./orchOwnerGuard');

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'file']);

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function requireOwner(ownerUserId) {
  const owner = ownerGuard.sessionIdOf(ownerUserId);
  if (!owner) throw fail('OWNER_REQUIRED', 'Нет владельца беседы', 403);
  return owner;
}

async function listMedia({ ownerUserId, mediaType, query = '', limit } = {}, hooks = {}) {
  const owner = requireOwner(ownerUserId);
  const store = hooks.mediaStore || require('./contentMediaStore');
  const page = await store.listMedia({
    ownerUserId: owner,
    mediaType: MEDIA_TYPES.has(String(mediaType)) ? String(mediaType) : undefined,
    q: String(query || '').slice(0, 100),
    limit: Math.min(50, Math.max(1, Number(limit) || 20)),
    scope: 'cms',
  });
  return {
    media: (page?.data || []).map((row) => ({
      id: row.id,
      file_name: row.file_name,
      media_type: row.media_type,
      title: row.title || null,
      created_at: row.created_at,
    })),
    has_more: Boolean(page?.has_more),
  };
}

async function listMediaModels({ kind = 'image' } = {}, hooks = {}) {
  const router = hooks.router || require('./orchModelRouter');
  const role = kind === 'video' ? 'video_gen' : 'image_gen';
  const models = await router.listModelsForRole(role, { limit: 30 });
  return { kind: role === 'video_gen' ? 'video' : 'image', models: models.map((row) => row.id) };
}

async function personalizePreview({
  ownerUserId,
  contactId,
  subject,
  message,
  greeting,
  signature,
} = {}, hooks = {}) {
  requireOwner(ownerUserId);
  if (!String(message || '').trim()) throw fail('EMPTY_MESSAGE', 'Нужен текст письма');
  const crm = hooks.crm || require('./orchCrmTools');
  await crm.getContact({ ownerUserId, contactId }, hooks.crmHooks || {});
  const ai = hooks.broadcastAi || require('./broadcastAiAgentService');
  const result = await ai.personalizeForRecipient({
    userId: Number(contactId),
    subject,
    greeting: greeting || undefined,
    body: message,
    signature: signature || '',
  });
  return {
    contact_id: Number(contactId),
    subject: result.subject,
    greeting: result.greeting,
    body: result.parts?.body ?? result.body,
    personalized: Boolean(result.personalized),
    reason: result.reason || null,
    sent: false,
  };
}

module.exports = {
  listMedia,
  listMediaModels,
  personalizePreview,
};
