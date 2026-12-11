/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Единая точка: роль (users.role) + dataScope для CRM/ленты.
 * TZ: A0 + задел под auth_email_domain_rules (этап A).
 */

const db = require('../db');
const logger = require('../utils/logger');
const { ROLES, PERMISSIONS } = require('/app/shared/permissions');
const { getLinkedWallet } = require('./wallet-service');
const identityService = require('./identity-service');
const roleActionCapabilitiesService = require('./roleActionCapabilitiesService');
const contactProvenanceService = require('./contactProvenanceService');

const ROLE_RANK = Object.freeze({
  [ROLES.GUEST]: 0,
  guest: 0,
  [ROLES.USER]: 1,
  user: 1,
  [ROLES.READONLY]: 2,
  readonly: 2,
  [ROLES.EDITOR]: 3,
  editor: 3,
});

const DOMAIN_VIEW_PERMISSION = 'view_domain_contacts';

let tablesReady = false;

function rankRole(role) {
  return ROLE_RANK[role] ?? ROLE_RANK.user;
}

function maxRole(a, b) {
  return rankRole(a) >= rankRole(b) ? a : b;
}

function normalizeRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === ROLES.EDITOR || r === 'editor') return ROLES.EDITOR;
  if (r === ROLES.READONLY || r === 'readonly') return ROLES.READONLY;
  if (r === ROLES.GUEST || r === 'guest') return ROLES.GUEST;
  return ROLES.USER;
}

/** Email/domain rules: только user|readonly (editor запрещён — TZ §2 / CHECK). */
function normalizeEmailRuleRole(role) {
  const r = normalizeRole(role);
  return r === ROLES.EDITOR ? ROLES.READONLY : r;
}

async function ensureTables() {
  if (tablesReady) return;
  const { pool } = require('../db');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_email_domain_rules (
      id SERIAL PRIMARY KEY,
      kind VARCHAR(16) NOT NULL CHECK (kind IN ('domain', 'email')),
      value TEXT NOT NULL,
      role VARCHAR(16) NOT NULL CHECK (role IN ('user', 'readonly')),
      domain_admin BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(kind, value)
    )
  `);
  await pool.query(`
    ALTER TABLE auth_email_domain_rules
      ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_auth_email_domain_rules_kind_value
      ON auth_email_domain_rules (kind, value)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_provenance (
      contact_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      imported_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_domain TEXT,
      source VARCHAR(32) NOT NULL DEFAULT 'import',
      job_id INTEGER REFERENCES contact_import_jobs(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (contact_user_id, imported_by)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_contact_provenance_imported_by
      ON contact_provenance (imported_by)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_contact_provenance_owner_domain
      ON contact_provenance (owner_domain)
  `);
  tablesReady = true;
  try {
    const contactProvenanceService = require('./contactProvenanceService');
    await contactProvenanceService.ensureMultiListSchema();
  } catch (e) {
    logger.warn('[accessResolver] provenance migrate:', e.message);
  }
}

async function lookupEmailRules(primaryEmail) {
  if (!primaryEmail) {
    return {
      emailRole: ROLES.USER,
      domainAdmin: false,
      domain: null,
    };
  }
  const email = String(primaryEmail).trim().toLowerCase();
  const domain = contactProvenanceService.extractDomain(email);

  const { rows: emailRows } = await db.getQuery()(
    `SELECT role, domain_admin FROM auth_email_domain_rules
     WHERE kind = 'email' AND value = $1
     LIMIT 1`,
    [email]
  );
  if (emailRows[0]) {
    return {
      emailRole: normalizeEmailRuleRole(emailRows[0].role),
      domainAdmin: Boolean(emailRows[0].domain_admin),
      domain,
    };
  }

  // TZ_EMAIL_INN_LOGIN_APPROVAL вариант A: kind=domain больше не влияет на роль
  return { emailRole: ROLES.USER, domainAdmin: false, domain };
}

async function resolveTokenRole(userId, { fresh = false } = {}) {
  const wallet = await getLinkedWallet(userId);
  if (!wallet) {
    return { tokenRole: ROLES.USER, hasWallet: false, wallet: null, accessLevel: null };
  }
  const authService = require('./auth-service');
  const accessLevel = await authService.getUserAccessLevel(wallet, { fresh });
  const tokenRole = normalizeRole(accessLevel?.level || ROLES.USER);
  return { tokenRole, hasWallet: true, wallet, accessLevel };
}

async function hasDomainViewPermission(role) {
  try {
    return await roleActionCapabilitiesService.roleHasPermission(role, DOMAIN_VIEW_PERMISSION);
  } catch {
    return false;
  }
}

/**
 * @param {number|null|undefined} userId
 * @param {{ fresh?: boolean }} [options] fresh — обойти кэш balanceOf (мутации / recompute)
 * @returns {Promise<object>}
 */
async function resolveAccess(userId, options = {}) {
  await ensureTables();
  const fresh = options.fresh === true;

  if (!userId) {
    return {
      role: ROLES.GUEST,
      tokenRole: null,
      emailRole: ROLES.USER,
      dataScope: 'none',
      domain: null,
      isDomainAdmin: false,
      permissions: {},
      walletAccessLevel: null,
    };
  }

  const { tokenRole, hasWallet, accessLevel } = await resolveTokenRole(userId, { fresh });
  const primaryEmail = await identityService.getPrimaryIdentityValue(userId, 'email');
  const emailRules = await lookupEmailRules(primaryEmail);
  const domain = emailRules.domain;

  let effectiveEmailRole = normalizeEmailRuleRole(emailRules.emailRole);
  if (emailRules.domainAdmin) {
    if (hasWallet && rankRole(tokenRole) >= rankRole(ROLES.READONLY)) {
      effectiveEmailRole = ROLES.READONLY;
    } else {
      // domain kind отключён (вариант A) — без wallet не поднимаем роль с domain-правила
      effectiveEmailRole = ROLES.USER;
    }
  }

  // Editor платформы — ТОЛЬКО баланс linked wallet (tokenRole).
  // Вход по email → editor, только если email связан с кошельком и на нём editor-токены.
  const cappedEmailRole = effectiveEmailRole === ROLES.EDITOR ? ROLES.READONLY : effectiveEmailRole;
  const role = tokenRole === ROLES.EDITOR
    ? ROLES.EDITOR
    : maxRole(tokenRole, cappedEmailRole);

  const isDomainAdmin = Boolean(
    emailRules.domainAdmin
    && hasWallet
    && rankRole(tokenRole) >= rankRole(ROLES.READONLY)
    && tokenRole !== ROLES.EDITOR
  );

  let dataScope = 'own';
  if (tokenRole === ROLES.EDITOR) {
    dataScope = 'global';
  } else if (isDomainAdmin && domain && (await hasDomainViewPermission(role))) {
    dataScope = 'domain';
  }

  let permissions = {};
  try {
    permissions = await roleActionCapabilitiesService.getActionsForUi(role);
  } catch (error) {
    logger.warn('[accessResolver] permissions:', error.message);
  }

  return {
    role,
    tokenRole,
    emailRole: effectiveEmailRole,
    dataScope,
    domain,
    isDomainAdmin,
    permissions,
    walletAccessLevel: accessLevel || null,
  };
}

/**
 * Единственная точка записи users.role (TZ §6).
 * @returns {Promise<object>} resolveAccess result
 */
async function recompute(userId) {
  if (!userId) return resolveAccess(null);
  // Пересчёт роли в БД — всегда свежий баланс
  const access = await resolveAccess(userId, { fresh: true });
  try {
    const { rows } = await db.getQuery()(
      `WITH upd AS (
         UPDATE users SET role = $1 WHERE id = $2 AND role IS DISTINCT FROM $1 RETURNING id
       )
       SELECT EXISTS (SELECT 1 FROM users WHERE id = $2) AS found`,
      [access.role, userId]
    );
    if (!rows[0]?.found) {
      logger.warn(`[accessResolver] recompute: user ${userId} not found`);
    }
  } catch (error) {
    logger.error(`[accessResolver] recompute user ${userId}:`, error.message);
    throw error;
  }
  return access;
}

async function recomputeAllWithWallets() {
  await ensureTables();
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT DISTINCT u.id
     FROM users u
     JOIN user_identities ui ON ui.user_id = u.id
     WHERE ui.provider_encrypted = encrypt_text('wallet', $1)`,
    [encryptionKey]
  );
  let updated = 0;
  for (const row of rows) {
    try {
      const before = await db.getQuery()('SELECT role FROM users WHERE id = $1', [row.id]);
      const access = await recompute(row.id);
      if (before.rows[0]?.role !== access.role) updated += 1;
    } catch (error) {
      logger.error(`[accessResolver] recompute wallet user ${row.id}:`, error.message);
    }
  }
  return { total: rows.length, updated };
}

/** Только вошедшие пользователи с живой сессией; остальным роль пересчитывается при входе. */
async function recomputeActiveSessionUsers() {
  const { rows } = await db.getQuery()(
    `SELECT DISTINCT (sess::jsonb ->> 'userId')::int AS id
     FROM session
     WHERE expire > NOW() AND (sess::jsonb ->> 'userId') ~ '^[0-9]+$'`
  );
  let updated = 0;
  for (const row of rows) {
    try {
      const before = await db.getQuery()('SELECT role FROM users WHERE id = $1', [row.id]);
      if (!before.rows[0]) continue;
      const access = await recompute(row.id);
      if (before.rows[0].role !== access.role) updated += 1;
    } catch (error) {
      logger.error(`[accessResolver] recompute session user ${row.id}:`, error.message);
    }
  }
  return { total: rows.length, updated };
}

async function recomputeAllWithEmailIdentities() {
  await ensureTables();
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT DISTINCT user_id AS id
     FROM user_identities
     WHERE provider_encrypted = encrypt_text('email', $1)`,
    [encryptionKey]
  );
  let updated = 0;
  for (const row of rows) {
    try {
      const before = await db.getQuery()('SELECT role FROM users WHERE id = $1', [row.id]);
      const access = await recompute(row.id);
      if (before.rows[0]?.role !== access.role) updated += 1;
    } catch (error) {
      logger.error(`[accessResolver] recompute email user ${row.id}:`, error.message);
    }
  }
  return { total: rows.length, updated };
}

/**
 * Primary email на домене зрителя (Boss@company.com → все @company.com).
 */
async function contactPrimaryEmailOnDomain(contactUserId, domain) {
  if (!contactUserId || !domain) return false;
  const email = await identityService.getPrimaryIdentityValue(contactUserId, 'email');
  if (!email || !String(email).includes('@')) return false;
  const emailDomain = String(email).split('@').pop().toLowerCase();
  return emailDomain === String(domain).toLowerCase();
}

/**
 * Собеседник по личной беседе (users u), пока зритель не удалил беседу «у себя».
 * Только просмотр: не даёт прав на правку, магазин и конференции.
 */
function privateChatPeerSql(viewerParam, contactExpr = 'u.id') {
  return `EXISTS (
    SELECT 1
    FROM conversation_participants me_cp
    INNER JOIN conversations pc
      ON pc.id = me_cp.conversation_id AND pc.conversation_type = 'private'
    INNER JOIN conversation_participants peer_cp
      ON peer_cp.conversation_id = me_cp.conversation_id AND peer_cp.user_id = ${contactExpr}
    WHERE me_cp.user_id = $${viewerParam}
      AND peer_cp.user_id <> me_cp.user_id
      AND EXISTS (
        SELECT 1 FROM messages pm
        WHERE pm.conversation_id = pc.id
          AND pm.message_type = 'admin_chat'
          AND pm.created_at > COALESCE(me_cp.cleared_at, '-infinity'::timestamp)
      )
  )`;
}

async function isPrivateChatPeer(viewerUserId, contactUserId) {
  const viewer = Number(viewerUserId);
  const contact = Number(contactUserId);
  if (!Number.isInteger(viewer) || !Number.isInteger(contact) || viewer <= 0 || contact <= 0 || viewer === contact) {
    return false;
  }
  const { rows } = await db.getQuery()(
    `SELECT ${privateChatPeerSql(1, '$2')} AS ok`,
    [viewer, contact]
  );
  return Boolean(rows[0]?.ok);
}

/**
 * Собеседник по public_chat (карточка контакта / консультация по объявлению).
 * Только просмотр своей public-пары, без CRM-правки.
 */
function publicChatPeerSql(viewerParam, contactExpr = 'u.id') {
  return `EXISTS (
    SELECT 1
    FROM conversation_participants me_cp
    INNER JOIN conversations pc
      ON pc.id = me_cp.conversation_id AND pc.conversation_type = 'public_chat'
    INNER JOIN conversation_participants peer_cp
      ON peer_cp.conversation_id = me_cp.conversation_id AND peer_cp.user_id = ${contactExpr}
    WHERE me_cp.user_id = $${viewerParam}
      AND peer_cp.user_id <> me_cp.user_id
      AND EXISTS (
        SELECT 1 FROM messages pm
        WHERE pm.conversation_id = pc.id
          AND pm.message_type = 'public'
          AND pm.created_at > COALESCE(me_cp.cleared_at, '-infinity'::timestamp)
      )
  )`;
}

async function isPublicChatPeer(viewerUserId, contactUserId) {
  const viewer = Number(viewerUserId);
  const contact = Number(contactUserId);
  if (!Number.isInteger(viewer) || !Number.isInteger(contact) || viewer <= 0 || contact <= 0 || viewer === contact) {
    return false;
  }
  const { rows } = await db.getQuery()(
    `SELECT ${publicChatPeerSql(1, '$2')} AS ok`,
    [viewer, contact]
  );
  return Boolean(rows[0]?.ok);
}

/**
 * Входящее обращение в любую сторону (contact_inbound_links): автор карточки ↔ написавший.
 * Обе стороны видят друг друга только по ID (TZ_CONTACTS_ACCESS_AND_MESSAGING §3.2–3.3).
 */
function inboundPeerSql(viewerParam, contactExpr = 'u.id') {
  return `EXISTS (
    SELECT 1 FROM contact_inbound_links cil
    WHERE (cil.owner_user_id = $${viewerParam} AND cil.sender_user_id = ${contactExpr})
       OR (cil.sender_user_id = $${viewerParam} AND cil.owner_user_id = ${contactExpr})
  )`;
}

async function isInboundPeer(viewerUserId, contactUserId) {
  const viewer = Number(viewerUserId);
  const contact = Number(contactUserId);
  if (!Number.isInteger(viewer) || !Number.isInteger(contact) || viewer <= 0 || contact <= 0 || viewer === contact) {
    return false;
  }
  const { rows } = await db.getQuery()(
    `SELECT ${inboundPeerSql(1, '$2')} AS ok`,
    [viewer, contact]
  );
  return Boolean(rows[0]?.ok);
}

const REPLY_ONLY_MESSAGE = 'Написать можно только в ответ на обращение';

/**
 * Не редактор пишет не редактору только в беседу, начатую обращением по карточке.
 * Роли отправителя/получателя проверяет canSendMessage; здесь — только наличие беседы.
 */
async function canReplyTo(senderUserId, recipientUserId) {
  return isInboundPeer(senderUserId, recipientUserId);
}

/** Личная (private) или публичная (public_chat) пара либо входящее обращение — доступ к ленте сообщений. */
async function isCardChatPeer(viewerUserId, contactUserId) {
  if (await isPrivateChatPeer(viewerUserId, contactUserId)) return true;
  if (await isInboundPeer(viewerUserId, contactUserId)) return true;
  if (await isPublicChatPeer(viewerUserId, contactUserId)) return true;
  // Редактор — в списке контактов у всех (поддержка), беседа доступна без прошлой переписки
  const { rows } = await db.getQuery()(
    `SELECT 1 FROM users WHERE id = $1 AND role = 'editor'`,
    [Number(contactUserId) || 0]
  );
  return rows.length > 0;
}

/**
 * SQL-фильтр списка CRM (users u).
 * own: я + imported_by (+ собеседники личных бесед при includeChatPeers).
 * domain: все с primary email @domain + provenance.owner_domain + platform editor (+ я).
 * @returns {number} next param index
 */
function appendContactsScopeWhere(access, viewerUserId, where, params, idx, { includeChatPeers = false } = {}) {
  if (!access || access.dataScope === 'global') {
    return idx;
  }
  if (access.dataScope === 'domain' && access.domain) {
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const domainParam = idx;
    const key1 = idx + 1;
    const key2 = idx + 2;
    const viewerParam = idx + 3;
    where.push(`(
      u.id = $${viewerParam}
      OR EXISTS (
        SELECT 1 FROM user_identities ui
        WHERE ui.user_id = u.id
          AND ui.is_primary = true
          AND ui.provider_encrypted = encrypt_text('email', $${key1})
          AND lower(split_part(decrypt_text(ui.provider_id_encrypted, $${key2}), '@', 2))
            = lower($${domainParam})
      )
      OR EXISTS (
        SELECT 1 FROM contact_provenance cp
        WHERE cp.contact_user_id = u.id
          AND lower(cp.owner_domain) = lower($${domainParam})
      )
    )`);
    params.push(
      String(access.domain).toLowerCase(),
      encryptionKey,
      encryptionKey,
      viewerUserId
    );
    return idx + 4;
  }
  // Набор id собирается один раз по индексам: OR из коррелированных EXISTS заставлял
  // перебирать всю таблицу users (~145k) с подзапросами на каждую строку (~20 с).
  const v = `$${idx}::int`;
  where.push(`u.id IN (
    SELECT ${v}
    UNION SELECT cp.contact_user_id FROM contact_provenance cp WHERE cp.imported_by = ${v}${includeChatPeers ? `
    UNION SELECT peer_cp.user_id
      FROM conversation_participants me_cp
      INNER JOIN conversations pc
        ON pc.id = me_cp.conversation_id AND pc.conversation_type = 'private'
      INNER JOIN conversation_participants peer_cp
        ON peer_cp.conversation_id = me_cp.conversation_id AND peer_cp.user_id <> me_cp.user_id
     WHERE me_cp.user_id = ${v}
       AND EXISTS (
         SELECT 1 FROM messages pm
          WHERE pm.conversation_id = pc.id
            AND pm.message_type = 'admin_chat'
            AND pm.created_at > COALESCE(me_cp.cleared_at, '-infinity'::timestamp)
       )
    UNION SELECT cil.sender_user_id FROM contact_inbound_links cil WHERE cil.owner_user_id = ${v}
    UNION SELECT cil.owner_user_id FROM contact_inbound_links cil WHERE cil.sender_user_id = ${v}
    UNION SELECT e.id FROM users e WHERE e.role = 'editor'` : ''}
  )`);
  params.push(viewerUserId);
  return idx + 1;
}

async function canViewContact(access, contactUserId, viewerUserId) {
  if (!access) return false;
  if (access.dataScope === 'global') return true;
  if (Number(contactUserId) === Number(viewerUserId)) return true;

  if (access.dataScope === 'domain' && access.domain) {
    if (await contactPrimaryEmailOnDomain(contactUserId, access.domain)) {
      return true;
    }
    const { rows } = await db.getQuery()(
      `SELECT 1 FROM contact_provenance
       WHERE contact_user_id = $1 AND lower(owner_domain) = lower($2)
       LIMIT 1`,
      [contactUserId, access.domain]
    );
    return Boolean(rows[0]);
  }

  const { rows } = await db.getQuery()(
    `SELECT 1 FROM contact_provenance
     WHERE contact_user_id = $1 AND imported_by = $2
     LIMIT 1`,
    [contactUserId, viewerUserId]
  );
  return Boolean(rows[0]);
}

async function canEditContact(access, contactUserId, viewerUserId) {
  if (!canEditContacts(access)) return false;
  return canViewContact(access, contactUserId, viewerUserId);
}

function hasActionPermission(access, permission) {
  return Boolean(access?.permissions?.[permission]);
}

/** Импорт, ручное добавление и рассылки — только редактор (TZ_CONTACTS_ACCESS_AND_MESSAGING §2). */
function canImportContacts(access) {
  return Boolean(
    access
    && access.dataScope === 'global'
    && hasActionPermission(access, PERMISSIONS.EDIT_CONTACTS)
  );
}

function canEditContacts(access) {
  return canImportContacts(access);
}

/** Звонки и конференции: редактор или право на личные звонки (не завязано на правку контактов). */
function canUseCalls(access) {
  if (!access) return false;
  return canEditContacts(access)
    || hasActionPermission(access, PERMISSIONS.PERSONAL_CALLS)
    || hasActionPermission(access, PERMISSIONS.SCHEDULE_CALLS);
}

/** Platform editor: только tokenRole=editor (linked wallet). Boss@ ≠ editor. */
function isPlatformEditor(access) {
  return Boolean(
    access
    && access.tokenRole === ROLES.EDITOR
    && access.dataScope === 'global'
    && hasActionPermission(access, PERMISSIONS.EDIT_CONTACTS)
  );
}

function canBroadcast(access) {
  return Boolean(
    access
    && access.dataScope === 'global'
    && hasActionPermission(access, PERMISSIONS.BROADCAST)
  );
}

async function filterContactIdsToScope(access, contactIds, viewerUserId) {
  if (!access || access.dataScope === 'global') {
    return contactIds;
  }
  const out = [];
  for (const id of contactIds) {
    if (await canViewContact(access, id, viewerUserId)) {
      out.push(id);
    }
  }
  return out;
}

/**
 * Участники для «Звонок» из списка контактов.
 * Как CRM-список (includeChatPeers): provenance + собеседники личных чатов.
 * canViewContact намеренно без chat-peers (конференции/правка) — для записи на звонок peers нужны.
 */
async function filterSchedulePeerIds(access, contactIds, viewerUserId) {
  const raw = [...new Set(
    (contactIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0)
  )];
  if (!raw.length) return [];
  if (!access || access.dataScope === 'global') return raw;

  const out = [];
  for (const id of raw) {
    if (await canViewContact(access, id, viewerUserId)) {
      out.push(id);
      continue;
    }
    if (await isPrivateChatPeer(viewerUserId, id) || await isInboundPeer(viewerUserId, id)) {
      out.push(id);
    }
  }
  return out;
}

function parseProfileOwnerId(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * TZ_PROFILE_OWNED_DATA: доступ к CRM/таблицам/admin-данным профиля.
 * own + чужой :id → 403 (даже при импорте); public лента/магазин этим helper не пользуются.
 * @returns {Promise<{ ok: boolean, status?: number, error?: string, profileId: number|null, access: object|null }>}
 */
async function assertCanAccessProfileOwnedData(viewerUserId, profileIdRaw, options = {}) {
  const profileId = parseProfileOwnerId(profileIdRaw);
  if (!profileId) {
    return { ok: false, status: 400, error: 'Invalid owner', profileId: null, access: null };
  }
  if (!viewerUserId) {
    return { ok: false, status: 401, error: 'Unauthorized', profileId, access: null };
  }
  // options.fresh — мутации CRM/таблиц/медиа (не читать кэш баланса)
  const access = await resolveAccess(viewerUserId, { fresh: options.fresh === true });
  if (!access || access.dataScope === 'none') {
    return { ok: false, status: 403, error: 'Forbidden', profileId, access };
  }
  const isSelf = Number(profileId) === Number(viewerUserId);
  if (access.dataScope === 'own' && !isSelf) {
    return { ok: false, status: 403, error: 'Forbidden', profileId, access };
  }
  const allowed = await canViewContact(access, profileId, viewerUserId);
  if (!allowed) {
    return { ok: false, status: 403, error: 'Forbidden', profileId, access };
  }
  return { ok: true, profileId, access };
}

function canViewImportJob(access, job, viewerUserId) {
  if (!access || !job) return false;
  if (access.dataScope === 'global' && hasActionPermission(access, PERMISSIONS.EDIT_CONTACTS)) {
    return true;
  }
  if (Number(job.requested_by) === Number(viewerUserId)) {
    return true;
  }
  if (
    access.dataScope === 'domain'
    && access.isDomainAdmin
    && hasActionPermission(access, PERMISSIONS.VIEW_DOMAIN_CONTACTS)
  ) {
    return true;
  }
  return false;
}

/** Кампания рассылки: global — любая, own/domain — только своя (sender_id). */
function canManageBroadcastCampaign(access, campaign, viewerUserId) {
  if (!access || !campaign) return false;
  if (access.dataScope === 'global') return true;
  return Number(campaign.sender_id) === Number(viewerUserId);
}

/** Задача парсера сайтов: platform editor — любая (вкл. по расписанию), иначе только своя. */
function canViewParserJob(access, job, viewerUserId) {
  if (!access || !job) return false;
  if (isPlatformEditor(access)) return true;
  return job.requested_by != null && Number(job.requested_by) === Number(viewerUserId);
}

function initialize() {
  ensureTables().catch((error) => {
    logger.warn('[accessResolver] initialize failed:', error.message);
  });
}

module.exports = {
  ROLE_RANK,
  ensureTables,
  resolveAccess,
  recompute,
  recomputeAllWithWallets,
  recomputeAllWithEmailIdentities,
  recomputeActiveSessionUsers,
  appendContactsScopeWhere,
  isPrivateChatPeer,
  isPublicChatPeer,
  isCardChatPeer,
  isInboundPeer,
  canReplyTo,
  REPLY_ONLY_MESSAGE,
  canViewContact,
  canEditContact,
  canEditContacts,
  canUseCalls,
  isPlatformEditor,
  canImportContacts,
  canBroadcast,
  filterContactIdsToScope,
  filterSchedulePeerIds,
  canViewImportJob,
  canManageBroadcastCampaign,
  canViewParserJob,
  parseProfileOwnerId,
  assertCanAccessProfileOwnedData,
  hasActionPermission,
  lookupEmailRules,
  initialize,
};
