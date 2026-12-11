/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Создание контакта по идентификаторам (email / телефон / telegram / кошелёк).
 * Уже существующий человек (по основной почте, telegram, кошельку) не дублируется — привязывается к списку создателя.
 * Общий код для POST /api/users/create и инструмента агента crm.contacts.create.
 */

const db = require('../db');
const { ROLES } = require('../shared/permissions');

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.expose = status < 500;
  return error;
}

function notifyContacts(hooks) {
  if (hooks.notifyContacts) return hooks.notifyContacts();
  const { broadcastContactsUpdate } = require('../wsHub');
  return broadcastContactsUpdate();
}

/**
 * @param {{ name?, email?, phone?, telegram?, wallet?, language? }} input
 * @param {{ creatorId?: number, creatorAccess?: object }} actor
 * @returns {Promise<{ attached: boolean, contact: object }>}
 */
async function createContact(input = {}, { creatorId = null, creatorAccess = null } = {}, hooks = {}) {
  const { name, email, phone, telegram, wallet, language } = input;
  const identityService = hooks.identityService || require('./identity-service');
  const contactProvenanceService = hooks.contactProvenanceService || require('./contactProvenanceService');
  const contactViewerFieldsService = hooks.contactViewerFieldsService || require('./contactViewerFieldsService');
  const accessResolver = hooks.accessResolver || require('./accessResolverService');

  const rawIdentities = [
    email ? { provider: 'email', value: email } : null,
    phone ? { provider: 'phone', value: phone } : null,
    telegram ? { provider: 'telegram', value: telegram } : null,
    wallet ? { provider: 'wallet', value: wallet } : null,
  ].filter(Boolean);

  const identities = [];
  for (const item of rawIdentities) {
    const validation = identityService.validateContactIdentityValue(item.provider, item.value);
    if (!validation.valid) throw fail(validation.error);
    identities.push({ provider: item.provider, provider_id: validation.value });
  }

  if (!identities.length) {
    throw fail('Укажите хотя бы один идентификатор: email, телефон, telegram или кошелёк');
  }

  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const dbq = db.getQuery();

  const existingIds = new Set();
  for (const idn of identities) {
    let existingUserId = null;
    if (idn.provider === 'email') {
      existingUserId = await identityService.findUserIdByPrimaryEmail(idn.provider_id);
    } else if (idn.provider === 'telegram' || idn.provider === 'wallet') {
      existingUserId = await identityService.findUserIdByIdentity(idn.provider, idn.provider_id);
    }
    if (existingUserId) existingIds.add(Number(existingUserId));
  }
  if (existingIds.size > 1) {
    throw fail('Указанные идентификаторы принадлежат разным контактам');
  }

  const rememberCreator = async (userId) => {
    if (!creatorId) return;
    await contactProvenanceService.recordManualCreateProvenance({
      contactUserId: userId,
      createdBy: creatorId,
    });
    const access = creatorAccess || await accessResolver.resolveAccess(creatorId);
    if (!accessResolver.isPlatformEditor(access) && name?.trim()) {
      await contactViewerFieldsService.upsertFields(
        creatorId,
        userId,
        { displayName: name.trim() },
        encryptionKey
      );
    }
  };

  // Уже есть человек с таким identity → прицепить к моему списку
  if (existingIds.size === 1) {
    const userId = [...existingIds][0];
    await rememberCreator(userId);
    notifyContacts(hooks);
    const identityPayload = await identityService.buildContactIdentityPayload(userId);
    let displayName = name?.trim() || null;
    if (!displayName) {
      const nameResult = await dbq(
        `SELECT CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN NULL
                ELSE decrypt_text(first_name_encrypted, $2) END as first_name,
                CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN NULL
                ELSE decrypt_text(last_name_encrypted, $2) END as last_name
         FROM users WHERE id = $1`,
        [userId, encryptionKey]
      );
      const fn = nameResult.rows[0]?.first_name || '';
      const ln = nameResult.rows[0]?.last_name || '';
      displayName = [fn, ln].filter(Boolean).join(' ').trim() || null;
    }
    return {
      attached: true,
      contact: {
        id: userId,
        name: displayName,
        email: identityPayload.email || null,
        phone: identityPayload.phone || null,
        telegram: identityPayload.telegram || null,
        wallet: identityPayload.wallet || null,
      },
    };
  }

  let firstName = '';
  let lastName = '';
  if (name?.trim()) {
    const parts = name.trim().split(' ');
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ') || '';
  }

  const preferredLanguage = Array.isArray(language) ? language : [];
  const ins = await dbq(
    `INSERT INTO users (first_name_encrypted, last_name_encrypted, preferred_language, role, created_at)
     VALUES (encrypt_text($1, $5), encrypt_text($2, $5), $3, $4, NOW())
     RETURNING id, created_at, preferred_language, is_blocked`,
    [firstName, lastName, JSON.stringify(preferredLanguage), ROLES.USER, encryptionKey]
  );
  const userId = ins.rows[0].id;

  for (const idn of identities) {
    const saveResult = await identityService.saveIdentity(userId, idn.provider, idn.provider_id, true);
    if (!saveResult.success) {
      throw fail(saveResult.error || 'Не удалось сохранить идентификатор', 500);
    }
  }

  await rememberCreator(userId);
  notifyContacts(hooks);

  const identityMap = Object.fromEntries(identities.map((idn) => [idn.provider, idn.provider_id]));
  return {
    attached: false,
    contact: {
      id: userId,
      name: [firstName, lastName].filter(Boolean).join(' ').trim() || null,
      email: identityMap.email || null,
      phone: identityMap.phone || null,
      telegram: identityMap.telegram || null,
      wallet: identityMap.wallet || null,
      created_at: ins.rows[0].created_at,
      preferred_language: preferredLanguage,
      is_blocked: false,
    },
  };
}

module.exports = {
  createContact,
};
