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
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db');
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission, getUserRole, requireImportContacts, requireEditContactsScoped, loadViewerAccess } = require('../middleware/permissions');
const { PERMISSIONS, ROLES, hasPermission } = require('../shared/permissions');

function requireViewContactsOrSelf(req, res, next) {
  const id = req.params?.id;
  const me = req.session?.userId || req.user?.id;
  if (
    id
    && me
    && !String(id).startsWith('guest_')
    && String(id) === String(me)
  ) {
    return next();
  }
  return requirePermission(PERMISSIONS.VIEW_CONTACTS)(req, res, next);
}

/** Свой профиль: email/telegram только через OTP / Telegram-бот, не свободный PATCH. */
function isSelfContact(req, contactUserId) {
  const me = req.session?.userId || req.user?.id;
  return Boolean(me) && Number(me) === Number(contactUserId);
}

const SELF_EMAIL_VERIFY_REQUIRED =
  'Для своего профиля email добавляется только после подтверждения кода';
const SELF_TELEGRAM_VERIFY_REQUIRED =
  'Для своего профиля Telegram привязывается только через бота';
const SELF_PRIMARY_EMAIL_CODE_REQUIRED = 'Основная почта меняется только через код';
const SELF_PRIMARY_EMAIL_DELETE_FORBIDDEN =
  'Основную почту нельзя удалить: сначала сделайте основной другую почту через код';

/** Смена основной почты чужого контакта (редактор, без кода) — в журнал. */
async function withPrimaryEmailLog(req, userId, action) {
  const identityService = require('../services/identity-service');
  const before = await identityService.getPrimaryIdentityValue(userId, 'email');
  const result = await action();
  if (result?.success === false) return result;
  const after = await identityService.getPrimaryIdentityValue(userId, 'email');
  if (before !== after) {
    await identityService.logIdentityChange({
      userId,
      action: 'primary_changed',
      oldValue: before,
      newValue: after,
      actorId: req.session?.userId || req.user?.id || null,
    });
  }
  return result;
}

async function getIdentityRowMeta(userId, identityId) {
  const encryptionKey = require('../utils/encryptionUtils').getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT decrypt_text(provider_encrypted, $2) AS provider,
            decrypt_text(provider_id_encrypted, $2) AS value,
            COALESCE(is_primary, false) AS is_primary
     FROM user_identities WHERE id = $1 AND user_id = $3`,
    [identityId, encryptionKey, userId]
  );
  if (!rows[0]) return null;
  return { ...rows[0], provider: String(rows[0].provider || '').toLowerCase() };
}

const { deleteUserById, deleteUsersByIds, listConsentsForUser, buildConsentsPayload, revokeIdentityConsent } = require('../services/userDeleteService');
const { getPrivacyDocsUrlPath } = (() => {
  // зеркало frontend getPrivacyDocsUrl (без Vue)
  const section = encodeURIComponent('политика и согласия');
  return {
    getPrivacyDocsUrlPath: () => `/content/published?section=${section}`,
  };
})();
const userContactFilesService = require('../services/userContactFilesService');
const contactViewerFieldsService = require('../services/contactViewerFieldsService');
const contactViewerTagsService = require('../services/contactViewerTagsService');
const contactInboundLinkService = require('../services/contactInboundLinkService');
const { broadcastContactsUpdate } = require('../wsHub');
const { errorStatus, publicErrorMessage, httpError } = require('../utils/publicError');
const { setSafeMediaHeaders } = require('../utils/safeMediaHeaders');
const {
  getPreference,
  setPreference,
  PreferenceValidationError
} = require('../services/userPreferencesService');
// const userService = require('../services/userService');

// console.log('[users.js] ROUTER LOADED');

const CONTACT_FILE_EXT_BY_MIME = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
});

const contactFilesUpload = multer({
  storage: multer.diskStorage({
    destination(req, file, cb) {
      const uid = Number(req.params.id);
      const viewerId = Number(req.user?.id || req.session?.userId);
      if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(viewerId) || viewerId <= 0) {
        return cb(httpError(400, 'Invalid user ID'));
      }
      const contactViewerFilesService = require('../services/contactViewerFilesService');
      const dir = contactViewerFilesService.viewerContactDir(viewerId, uid);
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // ignore
      }
      cb(null, dir);
    },
    filename(req, file, cb) {
      cb(null, `${crypto.randomUUID()}${CONTACT_FILE_EXT_BY_MIME[file.mimetype]}`);
    }
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter(req, file, cb) {
    if (CONTACT_FILE_EXT_BY_MIME[file.mimetype]) return cb(null, true);
    return cb(httpError(400, 'Допустимы изображения, PDF, TXT, CSV, DOCX, XLSX и ZIP'));
  },
});

router.use((req, res, next) => {
  // console.log('[users.js] ROUTER REQUEST:', req.method, req.originalUrl);
  next();
});

// Получение списка пользователей
// router.get('/', (req, res) => {
//   res.json({ message: 'Users API endpoint' });
// });

// Получить профиль текущего пользователя
/*
router.get('/profile', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    const user = await userService.getUserProfile(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.json({ success: true, user });
  } catch (error) {
    // console.error('Error getting user profile:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});
*/

// Обновить профиль текущего пользователя
/*
router.put('/profile', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    const profileData = req.body;
    const updatedUser = await userService.updateUserProfile(userId, profileData);
    res.json({ success: true, user: updatedUser, message: 'Profile updated successfully' });
  } catch (error) {
    // console.error('Error updating user profile:', error);
    // Можно добавить более специфичную обработку ошибок, например, если данные невалидны
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});
*/

// Получение списка пользователей с фильтрацией (CRM/Контакты)
router.get('/', requireAuth, requirePermission(PERMISSIONS.VIEW_CONTACTS), async (req, res, next) => {
  try {
    const {
      tagIds = '',
      myTagIds = '',
      excludeTagIds = '',
      excludeMyTagIds = '',
      createdDateFrom = '',
      createdDateTo = '',
      messageDateFrom = '',
      messageDateTo = '',
      contactType = 'all',
      search = '',
      newMessages = '',
      newMessagesDate = '',
      blocked = 'all',
      limit: limitParam = '1000',
      offset: offsetParam = '0',
      owner: ownerRaw = '',
      imported_by: importedByRaw = '',
      ids: idsRaw = '',
    } = req.query;
    const allowedLimits = [100, 500, 1000, 0];
    const parsedLimit = parseInt(limitParam, 10);
    const unlimited = parsedLimit === 0;
    const limit = unlimited
      ? 0
      : (allowedLimits.includes(parsedLimit) ? parsedLimit : 1000);
    const offset = unlimited ? 0 : Math.max(parseInt(offsetParam, 10) || 0, 0);
    const adminId = (req.user && req.user.id) || req.session?.userId;

    const accessResolver = require('../services/accessResolverService');
    const viewerAccess = req.viewerAccess
      || await accessResolver.resolveAccess(adminId);
    const isPlatformEditor = accessResolver.isPlatformEditor(viewerAccess);
    await contactViewerTagsService.ensureTables();

    // Получаем ключ шифрования
    const fs = require('fs');
    const path = require('path');
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();

    // --- Формируем условия ---
    const where = [];
    const params = [];
    let idx = 1;

    // TZ_PROFILE_OWNED_DATA: ?owner= / ?imported_by= → импорты профиля, не скоуп зрителя
    const profileOwnerRaw = ownerRaw || importedByRaw;
    const profileOwnerId = accessResolver.parseProfileOwnerId(profileOwnerRaw);
    if (profileOwnerId) {
      const { requestWantsFreshAccess } = require('../middleware/permissions');
      const gate = await accessResolver.assertCanAccessProfileOwnedData(adminId, profileOwnerId, {
        fresh: requestWantsFreshAccess(req),
      });
      if (!gate.ok) {
        return res.status(gate.status || 403).json({ success: false, error: gate.error || 'Forbidden' });
      }
      where.push(`EXISTS (
        SELECT 1 FROM contact_provenance cp
        WHERE cp.contact_user_id = u.id AND cp.imported_by = $${idx}
      )`);
      params.push(profileOwnerId);
      idx += 1;
    } else {
      // CRM dataScope: global / domain / own (TZ §6)
      idx = accessResolver.appendContactsScopeWhere(viewerAccess, adminId, where, params, idx, {
        includeChatPeers: true,
      });
    }

    // Себя в списке не показываем; в скоупе доступа свой id остаётся (свой профиль, заказы, корзина)
    if (Number.isInteger(Number(adminId)) && Number(adminId) > 0) {
      where.push(`u.id <> $${idx++}::int`);
      params.push(Number(adminId));
    }

    const idList = String(idsRaw || '')
      .split(',')
      .map((v) => Number(String(v).trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 2000);
    if (idList.length) {
      where.push(`u.id = ANY($${idx++}::int[])`);
      params.push(idList);
    }

    // Фильтр по дате создания контакта
    if (createdDateFrom) {
      where.push(`DATE(u.created_at) >= $${idx++}`);
      params.push(createdDateFrom);
    }
    if (createdDateTo) {
      where.push(`DATE(u.created_at) <= $${idx++}`);
      params.push(createdDateTo);
    }

    // Фильтр по дате исходящих сообщений (рассылка, ответы админа)
    if (messageDateFrom || messageDateTo) {
      const messageDateConditions = ['m.user_id = u.id', `m.direction = 'outgoing'`];
      if (messageDateFrom) {
        messageDateConditions.push(`DATE(m.created_at) >= $${idx++}`);
        params.push(messageDateFrom);
      }
      if (messageDateTo) {
        messageDateConditions.push(`DATE(m.created_at) <= $${idx++}`);
        params.push(messageDateTo);
      }
      where.push(`EXISTS (SELECT 1 FROM messages m WHERE ${messageDateConditions.join(' AND ')})`);
    }

    // Фильтр по типу контакта
    if (contactType !== 'all') {
      where.push(`EXISTS (
        SELECT 1 FROM user_identities ui
        WHERE ui.user_id = u.id AND ui.provider_encrypted = encrypt_text($${idx++}, $${idx++})
      )`);
      params.push(contactType);
      params.push(encryptionKey);
    }

    // Фильтр по поиску: exact (id/email/phone/ИНН) + HMAC-токены (без decrypt LIKE-scan)
    if (search) {
      const contactSearchIndex = require('../services/contactSearchIndexService');
      const identitySearchOwnOnly = !profileOwnerId && viewerAccess?.dataScope === 'own';
      idx = await contactSearchIndex.appendSearchWhere(String(search).trim(), where, params, idx, {
        encryptionKey,
        identitySearchOwnOnly,
        adminId,
      });
    }

    // Фильтр по блокировке
    if (blocked === 'blocked') {
      where.push(`u.is_blocked = true`);
    } else if (blocked === 'unblocked') {
      where.push(`u.is_blocked = false`);
    }

    // Фильтр по новым (непрочитанным) сообщениям: yes | 24h | date
    const newMessagesModes = new Set(['yes', '24h', 'date']);
    const newMessagesDateOnly = String(newMessagesDate || '').trim();
    const hasValidNewMessagesDate = /^\d{4}-\d{2}-\d{2}$/.test(newMessagesDateOnly);
    const applyNewMessagesFilter = adminId && (
      newMessages === 'yes'
      || newMessages === '24h'
      || (newMessages === 'date' && hasValidNewMessagesDate)
    );

    if (applyNewMessagesFilter) {
      const adminIdParam = idx++;
      const unreadConditions = [
        'm.sender_id = u.id',
        `m.sender_id IS DISTINCT FROM $${adminIdParam}`,
        `m.role = 'user'`,
        `COALESCE(m.direction, 'incoming') = 'incoming'`,
        `m.message_type IN ('public', 'admin_chat')`,
        `m.user_id = $${adminIdParam}`,
        `m.created_at > COALESCE(
          (SELECT arm.last_read_at FROM admin_read_messages arm WHERE arm.admin_id = $${adminIdParam} AND arm.user_id = u.id),
          '1970-01-01'::timestamptz
        )`,
      ];
      params.push(adminId);

      if (newMessages === '24h') {
        unreadConditions.push(`m.created_at >= NOW() - INTERVAL '24 hours'`);
      } else if (newMessages === 'date' && hasValidNewMessagesDate) {
        unreadConditions.push(`DATE(m.created_at) = $${idx++}`);
        params.push(newMessagesDateOnly);
      }

      where.push(`EXISTS (SELECT 1 FROM messages m WHERE ${unreadConditions.join(' AND ')})`);
    }

    const tagIdArr = tagIds ? String(tagIds).split(',').map(Number).filter(Boolean) : [];
    if (tagIdArr.length > 0) {
      if (!isPlatformEditor) {
        return res.status(400).json({
          success: false,
          error: 'Фильтр tagIds доступен только редактору; используйте myTagIds'
        });
      }
      where.push(`u.id IN (
        SELECT utl_inner.user_id
        FROM user_tag_links utl_inner
        WHERE utl_inner.tag_id = ANY($${idx++})
        GROUP BY utl_inner.user_id
        HAVING COUNT(DISTINCT utl_inner.tag_id) = $${idx++}
      )`);
      params.push(tagIdArr, tagIdArr.length);
    }

    const myTagIdArr = myTagIds ? String(myTagIds).split(',').map(Number).filter(Boolean) : [];
    if (myTagIdArr.length > 0) {
      where.push(`u.id IN (
        SELECT cvtl.contact_user_id
        FROM contact_viewer_tag_links cvtl
        WHERE cvtl.viewer_user_id = $${idx++}
          AND cvtl.tag_id = ANY($${idx++})
        GROUP BY cvtl.contact_user_id
        HAVING COUNT(DISTINCT cvtl.tag_id) = $${idx++}
      )`);
      params.push(adminId, myTagIdArr, myTagIdArr.length);
    }

    const excludeTagIdArr = excludeTagIds ? String(excludeTagIds).split(',').map(Number).filter(Boolean) : [];
    if (excludeTagIdArr.length > 0) {
      if (!isPlatformEditor) {
        return res.status(400).json({
          success: false,
          error: 'Фильтр excludeTagIds доступен только редактору; используйте excludeMyTagIds'
        });
      }
      where.push(`u.id NOT IN (
        SELECT utl_ex.user_id
        FROM user_tag_links utl_ex
        WHERE utl_ex.tag_id = ANY($${idx++})
      )`);
      params.push(excludeTagIdArr);
    }

    const excludeMyTagIdArr = excludeMyTagIds ? String(excludeMyTagIds).split(',').map(Number).filter(Boolean) : [];
    if (excludeMyTagIdArr.length > 0) {
      where.push(`u.id NOT IN (
        SELECT cvtl_ex.contact_user_id
        FROM contact_viewer_tag_links cvtl_ex
        WHERE cvtl_ex.viewer_user_id = $${idx++}
          AND cvtl_ex.tag_id = ANY($${idx++})
      )`);
      params.push(adminId, excludeMyTagIdArr);
    }

    // --- COUNT для пагинации ---
    let countSql = 'SELECT COUNT(DISTINCT u.id) AS cnt FROM users u';
    const countParams = [...params];

    if (where.length > 0) {
      countSql += ` WHERE ${where.join(' AND ')} `;
    }

    const countResult = await db.getQuery()(countSql, countParams);
    const userTotal = parseInt(countResult.rows[0]?.cnt || 0, 10);

    // Лёгкий режим: только id для массового выбора (рассылка / парсинг) — без decrypt и лишних JOIN
    const idsOnlyRaw = String(req.query.idsOnly || req.query.ids_only || '').toLowerCase();
    const idsOnly = idsOnlyRaw === '1' || idsOnlyRaw === 'true' || idsOnlyRaw === 'yes';
    if (idsOnly) {
      let idsSql = 'SELECT u.id FROM users u';
      if (where.length > 0) {
        idsSql += ` WHERE ${where.join(' AND ')} `;
      }
      idsSql += ' ORDER BY u.id';
      if (!unlimited) {
        idsSql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(limit, offset);
      }
      const idsResult = await db.getQuery()(idsSql, params);
      const ids = idsResult.rows.map((row) => row.id);
      return res.json({
        success: true,
        ids,
        total: userTotal,
        limit: unlimited ? 0 : limit,
        offset,
        idsOnly: true
      });
    }

    // --- Основной SQL ---
    let sql = `
      SELECT u.id, 
        CASE 
          WHEN u.first_name_encrypted IS NULL OR u.first_name_encrypted = '' THEN NULL
          ELSE decrypt_text(u.first_name_encrypted, $${idx++})
        END as first_name,
        CASE 
          WHEN u.last_name_encrypted IS NULL OR u.last_name_encrypted = '' THEN NULL
          ELSE decrypt_text(u.last_name_encrypted, $${idx++})
        END as last_name,
        u.created_at, u.preferred_language, u.is_blocked, u.role,
        CASE 
          WHEN u.role = 'editor' THEN 'editor'
          WHEN u.role = 'readonly' THEN 'editor'  -- readonly админы тоже editor
          ELSE 'user'
        END as contact_type,
        (SELECT decrypt_text(provider_id_encrypted, $${idx++}) FROM user_identities WHERE user_id = u.id AND provider_encrypted = encrypt_text('email', $${idx++}) AND is_primary = true LIMIT 1) AS email,
        (SELECT decrypt_text(provider_id_encrypted, $${idx++}) FROM user_identities WHERE user_id = u.id AND provider_encrypted = encrypt_text('phone', $${idx++}) AND is_primary = true LIMIT 1) AS phone,
        (SELECT decrypt_text(provider_id_encrypted, $${idx++}) FROM user_identities WHERE user_id = u.id AND provider_encrypted = encrypt_text('telegram', $${idx++}) LIMIT 1) AS telegram,
        (SELECT decrypt_text(provider_id_encrypted, $${idx++}) FROM user_identities WHERE user_id = u.id AND provider_encrypted = encrypt_text('wallet', $${idx++}) LIMIT 1) AS wallet,
        COALESCE(
          (SELECT array_agg(utl.tag_id ORDER BY utl.tag_id)
           FROM user_tag_links utl
           WHERE utl.user_id = u.id),
          ARRAY[]::int[]
        ) AS tag_ids,
        (SELECT MAX(m.created_at)
         FROM messages m
         WHERE m.user_id = u.id AND m.direction = 'outgoing') AS last_message_at,
        (SELECT cp.owner_domain FROM contact_provenance cp
         WHERE cp.contact_user_id = u.id AND cp.imported_by = $${idx}
         LIMIT 1) AS owner_domain,
        (SELECT cp.imported_by FROM contact_provenance cp
         WHERE cp.contact_user_id = u.id AND cp.imported_by = $${idx}
         LIMIT 1) AS imported_by_user_id,
        (SELECT iu.role FROM contact_provenance cp JOIN users iu ON iu.id = cp.imported_by
         WHERE cp.contact_user_id = u.id AND cp.imported_by = $${idx} LIMIT 1) AS imported_by_role,
        (SELECT decrypt_text(ui.provider_id_encrypted, $${idx + 1})
         FROM contact_provenance cp
         JOIN user_identities ui ON ui.user_id = cp.imported_by
           AND ui.provider_encrypted = encrypt_text('email', $${idx + 2})
           AND ui.is_primary = true
         WHERE cp.contact_user_id = u.id AND cp.imported_by = $${idx}
         LIMIT 1) AS imported_by_email
      FROM users u
    `;
    // 10 placeholders for name+identities decrypt/encrypt; then viewer + 2 keys for provenance email
    params.push(
      encryptionKey, encryptionKey, encryptionKey, encryptionKey, encryptionKey,
      encryptionKey, encryptionKey, encryptionKey, encryptionKey, encryptionKey,
      adminId, encryptionKey, encryptionKey
    );
    idx += 3;

    // Редакторы (администрация сайта) — вверху списка у всех
    const listOrder = ` ORDER BY (u.role = 'editor') DESC, u.id `;
    const whereParts = [...where];

    if (!unlimited) {
      // Страница id — двумя запросами по индексам (role / PK): сортировка по выражению
      // перебирает весь скоуп (у редактора ~145k строк, секунды)
      const scopeSql = where.length > 0 ? ` AND ${where.join(' AND ')}` : '';
      const { rows: editorRows } = await db.getQuery()(
        `SELECT u.id FROM users u WHERE u.role = 'editor'${scopeSql} ORDER BY u.id`,
        countParams
      );
      const editorIds = editorRows.map((r) => r.id);
      const pageIds = editorIds.slice(offset, offset + limit);
      const restLimit = limit - pageIds.length;
      if (restLimit > 0) {
        const restParams = [...countParams, restLimit, Math.max(offset - editorIds.length, 0)];
        const n = countParams.length;
        const { rows: restRows } = await db.getQuery()(
          `SELECT u.id FROM users u WHERE u.role IS DISTINCT FROM 'editor'${scopeSql}
           ORDER BY u.id LIMIT $${n + 1} OFFSET $${n + 2}`,
          restParams
        );
        pageIds.push(...restRows.map((r) => r.id));
      }
      whereParts.push(`u.id = ANY($${idx++}::int[])`);
      params.push(pageIds);
    }

    if (whereParts.length > 0) {
      sql += ` WHERE ${whereParts.join(' AND ')} `;
    }
    sql += listOrder;

    // --- Выполняем запрос ---
    const usersResult = await db.getQuery()(sql, params);
    const users = usersResult.rows;

    // Собеседник из личных бесед (own, не свой импорт) — без чужих email/телефона/telegram/кошелька.
    const isChatPeerOnly = (u) => (
      !profileOwnerId
      && viewerAccess?.dataScope === 'own'
      && Number(u.id) !== Number(adminId)
      && !u.imported_by_user_id
    );

    // --- Формируем ответ для зарегистрированных пользователей ---
    const contacts = users.map(u => ({
      id: u.id,
      name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || null,
      email: isChatPeerOnly(u) ? null : (u.email || null),
      phone: isChatPeerOnly(u) ? null : (u.phone || null),
      telegram: isChatPeerOnly(u) ? null : (u.telegram || null),
      wallet: isChatPeerOnly(u) ? null : (u.wallet || null),
      created_at: u.created_at,
      preferred_language: u.preferred_language || [],
      is_blocked: u.is_blocked || false,
      contact_type: u.contact_type || 'user',
      role: u.role || 'user',
      tag_ids: Array.isArray(u.tag_ids) ? u.tag_ids : [],
      last_message_at: u.last_message_at || null,
      owner_domain: u.owner_domain || null,
      imported_by_user_id: u.imported_by_user_id || null,
      imported_by_email: u.imported_by_email || null,
      imported_by_role: u.imported_by_role || null,
    }));

    const contactExtrasMap = await userContactFilesService.getContactExtrasMapForUserIds(
      contacts.map((contact) => contact.id),
      encryptionKey
    );

    for (const contact of contacts) {
      const extras = contactExtrasMap[contact.id];
      contact.crm_comment = extras?.comment ?? null;
      contact.crm_link = extras?.link ?? null;
      contact.crm_files = []; // личные файлы ниже
    }

    const isEditor = accessResolver.isPlatformEditor(viewerAccess);
    await contactViewerFieldsService.applyOverlayToContacts(
      adminId,
      contacts,
      encryptionKey,
      { isPlatformEditor: isEditor }
    );

    const contactViewerFilesService = require('../services/contactViewerFilesService');
    const filesMap = await contactViewerFilesService.getFilesMapForViewer(
      adminId,
      contacts.map((c) => c.id)
    );
    for (const contact of contacts) {
      contact.crm_files = filesMap[contact.id] || [];
    }

    const myTagsMap = await contactViewerTagsService.getMyTagIdsMap(
      adminId,
      contacts.map((c) => c.id)
    );
    for (const contact of contacts) {
      contact.my_tag_ids = myTagsMap[contact.id] || [];
    }

    // Собеседник (обращение по карточке / личная беседа): только ID и карточка обращения (TZ_CONTACTS_ACCESS_AND_MESSAGING §3.2)
    const peerIds = users.filter(isChatPeerOnly).map((u) => Number(u.id));
    if (peerIds.length) {
      const peerSet = new Set(peerIds);
      const cardsMap = await contactInboundLinkService.getCardsMap(adminId, peerIds);
      for (const contact of contacts) {
        if (!peerSet.has(Number(contact.id))) continue;
        Object.assign(contact, {
          name: null,
          system_name: null,
          crm_comment: null,
          crm_link: null,
          crm_files: [],
          tag_ids: [],
          my_tag_ids: [],
          owner_domain: null,
          peer_only: true,
          inbound_card: cardsMap[contact.id] || null,
        });
      }
    }

    // --- Гостевые контакты (на первой странице) + их количество в total на всех страницах ---
    let guestContacts = [];
    let guestCount = 0;
    const canIncludeGuests = viewerAccess.dataScope === 'global'
      && tagIdArr.length === 0
      && !search
      && !idList.length
      && !createdDateFrom
      && !createdDateTo
      && !messageDateFrom
      && !messageDateTo
      && !newMessagesModes.has(newMessages)
      && contactType === 'all'
      && blocked === 'all';

    const guestGroupsCte = `
      WITH decrypted_guests AS (
        SELECT 
          id,
          decrypt_text(identifier_encrypted, $1) as guest_identifier,
          channel,
          created_at,
          user_id,
          metadata
        FROM unified_guest_messages
        WHERE user_id IS NULL
      ),
      first_messages AS (
        SELECT DISTINCT ON (guest_identifier, channel)
          id as guest_id,
          guest_identifier,
          channel,
          metadata,
          created_at
        FROM decrypted_guests
        ORDER BY guest_identifier, channel, id ASC
      ),
      guest_groups AS (
        SELECT 
          fm.guest_id,
          fm.guest_identifier,
          fm.channel,
          fm.metadata,
          fm.created_at,
          MAX(dg.created_at) as last_message_at,
          COUNT(*) as message_count
        FROM first_messages fm
        JOIN decrypted_guests dg ON dg.guest_identifier = fm.guest_identifier AND dg.channel = fm.channel
        GROUP BY fm.guest_id, fm.guest_identifier, fm.channel, fm.metadata, fm.created_at
      )`;

    if (canIncludeGuests) {
      if (offset === 0) {
        const guestContactsResult = await db.getQuery()(
          `${guestGroupsCte}
          SELECT 
            ROW_NUMBER() OVER (ORDER BY last_message_at DESC NULLS LAST, guest_id ASC) as guest_number,
            guest_id,
            guest_identifier,
            channel,
            created_at,
            last_message_at,
            message_count,
            metadata
          FROM guest_groups
          ORDER BY last_message_at DESC NULLS LAST, guest_id ASC`,
          [encryptionKey]
        );

        guestCount = guestContactsResult.rows.length;

        guestContacts = guestContactsResult.rows.map((g) => {
          const channelMap = {
            'web': '🌐',
            'telegram': '📱',
            'email': '✉️'
          };
          const icon = channelMap[g.channel] || '👤';
          const rawId = g.guest_identifier.replace(`${g.channel}:`, '');
          
          let metadata = g.metadata || {};
          if (typeof metadata === 'string') {
            try {
              metadata = JSON.parse(metadata);
            } catch (e) {
              metadata = {};
            }
          }
          
          let displayName;
          if (metadata.custom_name) {
            displayName = metadata.custom_name;
          } else if (g.channel === 'email') {
            displayName = `${icon} ${rawId}`;
          } else if (g.channel === 'telegram') {
            displayName = `${icon} Telegram (${rawId})`;
          } else {
            displayName = `${icon} Гость ${g.guest_number}`;
          }
          
          return {
            id: `guest_${g.guest_id}`,
            guest_number: parseInt(g.guest_number),
            guest_identifier: g.guest_identifier,
            name: displayName,
            email: g.channel === 'email' ? rawId : null,
            phone: null,
            telegram: g.channel === 'telegram' ? rawId : null,
            wallet: null,
            created_at: g.created_at,
            preferred_language: [],
            is_blocked: false,
            contact_type: 'guest',
            role: 'guest',
            tag_ids: [],
            last_message_at: g.last_message_at || null,
            guest_info: {
              channel: g.channel,
              message_count: parseInt(g.message_count),
              last_message_at: g.last_message_at
            }
          };
        });
      } else {
        const guestCountResult = await db.getQuery()(
          `${guestGroupsCte}
          SELECT COUNT(*)::int AS cnt FROM guest_groups`,
          [encryptionKey]
        );
        guestCount = parseInt(guestCountResult.rows[0]?.cnt || 0, 10);
      }
    }

    // Гости — в начале первой страницы (свежие сверху), затем обычные контакты
    const allContacts = [...guestContacts, ...contacts];
    const total = userTotal + guestCount;

    res.json({
      success: true,
      contacts: allContacts,
      total,
      limit,
      offset,
      hasMore: offset + contacts.length < userTotal
    });
  } catch (error) {
    logger.error('Error fetching contacts:', error);
    next(error);
  }
});

// GET /api/users - Получить список всех пользователей (пример, может требовать прав администратора)
// В текущей реализации этот маршрут не используется и закомментирован
/*
router.get('/', async (req, res) => {
  try {
    // const users = await userService.getAllUsers(); // Удаляем
    await userService.getAllUsers(); // Просто вызываем, если нужно действие, но результат не используется
    // res.json({ success: true, users });
    res.json({ success: true, message: "Users retrieved" }); // Пример ответа без данных
  } catch (error) {
    console.error('Error getting all users:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});
*/

// Получить просмотренные контакты
router.get('/read-contacts-status', async (req, res) => {
  try {
    const adminId = req.user && req.user.id;
    if (!adminId) {
      return res.status(401).json({ error: 'Unauthorized: adminId missing' });
    }
    const result = await db.query(
      'SELECT contact_id FROM admin_read_contacts WHERE admin_id = $1',
      [adminId]
    );
    res.json(result.rows.map(r => r.contact_id));
  } catch (e) {
    console.error('[ERROR] /read-contacts-status:', e);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Пометить контакт как просмотренный
router.post('/mark-contact-read', async (req, res) => {
  try {
    const { contactId } = req.body;
    
    if (!contactId) {
      console.log('[ERROR] /mark-contact-read: contactId missing');
      return res.status(400).json({ error: 'contactId required' });
    }

    // НОВАЯ СИСТЕМА РОЛЕЙ: используем shared/permissions.js
    const { hasPermission, ROLES } = require('/app/shared/permissions');
    
    // Определяем роль пользователя через новую систему
    let userRole = ROLES.GUEST; // По умолчанию гость
    
    if (req.user?.userAccessLevel) {
      // Используем новую систему ролей
      if (req.user.userAccessLevel.level === ROLES.READONLY || req.user.userAccessLevel.level === 'readonly') {
        userRole = ROLES.READONLY;
      } else if (req.user.userAccessLevel.level === ROLES.EDITOR || req.user.userAccessLevel.level === 'editor') {
        userRole = ROLES.EDITOR;
      } else if (req.user.userAccessLevel.level === ROLES.USER || req.user.userAccessLevel.level === 'user') {
        userRole = ROLES.USER;
      }
    } else if (req.user?.id) {
      // Fallback для старой системы
      userRole = ROLES.USER;
    }
    
    console.log('[DEBUG] /mark-contact-read: userRole:', userRole);
    
    // Проверяем права через новую систему
    if (!hasPermission(userRole, PERMISSIONS.VIEW_CONTACTS)) {
      console.log('[ERROR] /mark-contact-read: Insufficient permissions for role:', userRole);
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    
    // ИСПРАВЛЕННАЯ ЛОГИКА: все админы (EDITOR и READONLY) могут влиять на цвет контактов
    let adminId;
    if (req.user?.id && (userRole === ROLES.EDITOR || userRole === ROLES.READONLY)) {
      // Админы (редактор и чтение) могут записывать в admin_read_contacts
      adminId = req.user.id;
      console.log('[DEBUG] /mark-contact-read: Using admin ID:', adminId, 'Role:', userRole);
      
      // Админ может помечать любого контакта как прочитанного, включая самого себя
    } else {
      // Для всех остальных ролей (GUEST, USER) - НЕ записываем в БД
      console.log('[DEBUG] /mark-contact-read: User role is not editor/readonly, not recording in admin_read_contacts. Role:', userRole);
      return res.json({ success: true }); // Просто возвращаем успех без записи в БД
    }
    
    const contactIdStr = String(contactId);
    console.log('[DEBUG] /mark-contact-read: Final adminId:', adminId, 'contactId:', contactIdStr);
    
    await db.query(
      'INSERT INTO admin_read_contacts (admin_id, contact_id, read_at) VALUES ($1, $2, NOW()) ON CONFLICT (admin_id, contact_id) DO UPDATE SET read_at = NOW()',
      [adminId, contactIdStr]
    );
    
    console.log('[SUCCESS] /mark-contact-read: Contact marked as read');
    res.json({ success: true });
  } catch (e) {
    console.error('[ERROR] /mark-contact-read:', e);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Заблокировать пользователя
// Блокировка пользователя
router.patch('/:id/block', requireAuth, requirePermission(PERMISSIONS.BLOCK_USERS), async (req, res) => {
  try {
    const userId = req.params.id;
    await db.query('UPDATE users SET is_blocked = true, blocked_at = NOW() WHERE id = $1', [userId]);
    res.json({ success: true, message: 'Пользователь заблокирован' });
  } catch (e) {
    logger.error('Ошибка блокировки пользователя:', e);
    res.status(500).json({ success: false, error: 'Ошибка блокировки пользователя' });
  }
});

// Разблокировать пользователя
// Разблокировка пользователя
router.patch('/:id/unblock', requireAuth, requirePermission(PERMISSIONS.BLOCK_USERS), async (req, res) => {
  try {
    const userId = req.params.id;
    await db.query('UPDATE users SET is_blocked = false, blocked_at = NULL WHERE id = $1', [userId]);
    res.json({ success: true, message: 'Пользователь разблокирован' });
  } catch (e) {
    logger.error('Ошибка разблокировки пользователя:', e);
    res.status(500).json({ success: false, error: 'Ошибка разблокировки пользователя' });
  }
});

// Обновить пользователя (в том числе is_blocked)
// Обновление данных пользователя
/** Свой профиль — без права правки контактов (только своё имя); чужие — редактор. */
function requireEditContactsOrSelf() {
  const editorOnly = requireEditContactsScoped();
  return async (req, res, next) => {
    if (!isSelfContact(req, req.params.id)) return editorOnly(req, res, next);
    try {
      req.viewerAccess = await loadViewerAccess(req);
      return next();
    } catch (error) {
      logger.error('[users] requireEditContactsOrSelf:', error);
      return res.status(500).json({ success: false, error: 'Ошибка проверки прав доступа' });
    }
  };
}

router.patch('/:id', requireAuth, requireEditContactsOrSelf(), async (req, res) => {
  try {
    const userId = req.params.id;
    const viewerId = req.user?.id || req.session?.userId;
    const accessResolver = require('../services/accessResolverService');

    if (!String(userId).startsWith('guest_') && !isSelfContact(req, userId)) {
      const allowed = await accessResolver.canEditContact(req.viewerAccess, userId, viewerId);
      if (!allowed) {
        return res.status(403).json({ success: false, error: 'Доступ к этому контакту запрещен' });
      }
    } else if (req.viewerAccess?.dataScope !== 'global') {
      return res.status(403).json({ success: false, error: 'Доступ к гостевым контактам запрещен' });
    }

    const { first_name, last_name, name, preferred_language, language, is_blocked, email, phone, telegram, wallet, comment, link } = req.body;
    const isEditor = accessResolver.isPlatformEditor(req.viewerAccess);
    const self = !String(userId).startsWith('guest_') && isSelfContact(req, userId);

    // Получаем ключ шифрования один раз
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();

    // Обработка гостевых контактов (guest_123)
    if (userId.startsWith('guest_')) {
      if (!isEditor) {
        return res.status(403).json({ success: false, error: 'Гостевые контакты доступны только редактору' });
      }
      const guestId = parseInt(userId.replace('guest_', ''));

      if (isNaN(guestId)) {
        return res.status(400).json({ success: false, error: 'Invalid guest ID format' });
      }

      // Проверяем, существует ли гость и получаем его идентификатор
      const guestResult = await db.getQuery()(
        `WITH decrypted_guest AS (
          SELECT 
            id,
            decrypt_text(identifier_encrypted, $2) as guest_identifier,
            channel,
            metadata
          FROM unified_guest_messages
          WHERE user_id IS NULL
        )
        SELECT 
          id as first_message_id,
          guest_identifier,
          channel,
          metadata
        FROM decrypted_guest
        WHERE id = $1
        LIMIT 1`,
        [guestId, encryptionKey]
      );

      if (guestResult.rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Guest contact not found' });
      }

      const guest = guestResult.rows[0];
      const firstMessageId = guest.first_message_id;
      let metadata = guest.metadata || {};

      // Если metadata - строка, парсим её
      if (typeof metadata === 'string') {
        try {
          metadata = JSON.parse(metadata);
        } catch (e) {
          metadata = {};
        }
      }

      // Обработка имени гостя
      let hasUpdates = false;
      if (name !== undefined) {
        const nameParts = name.trim().split(' ');
        metadata.custom_name = name.trim();
        metadata.custom_first_name = nameParts[0] || '';
        metadata.custom_last_name = nameParts.slice(1).join(' ') || '';
        hasUpdates = true;
      } else {
        if (first_name !== undefined) {
          metadata.custom_first_name = first_name;
          // Обновляем полное имя, если есть
          if (metadata.custom_last_name) {
            metadata.custom_name = `${first_name} ${metadata.custom_last_name}`.trim();
          } else {
            metadata.custom_name = first_name;
          }
          hasUpdates = true;
        }
        if (last_name !== undefined) {
          metadata.custom_last_name = last_name;
          // Обновляем полное имя, если есть
          if (metadata.custom_first_name) {
            metadata.custom_name = `${metadata.custom_first_name} ${last_name}`.trim();
          } else {
            metadata.custom_name = last_name;
          }
          hasUpdates = true;
        }
      }

      // Если имя пустое, удаляем кастомное имя
      if (name === '' || (first_name === '' && last_name === '')) {
        delete metadata.custom_name;
        delete metadata.custom_first_name;
        delete metadata.custom_last_name;
        hasUpdates = true;
      }

      if (!hasUpdates) {
        return res.status(400).json({ success: false, error: 'Нет данных для обновления' });
      }

      // Обновляем metadata первого сообщения гостя
      await db.getQuery()(
        `UPDATE unified_guest_messages 
         SET metadata = $1 
         WHERE id = $2`,
        [JSON.stringify(metadata), firstMessageId]
      );

      broadcastContactsUpdate();
      return res.json({
        success: true,
        message: 'Имя гостя обновлено'
      });
    }

    // Обработка обычных пользователей
    const fields = [];
    const values = [];
    let idx = 1;
    let identityUpdated = false;

    const userIdNum = Number(userId);
    if (isNaN(userIdNum)) {
      return res.status(400).json({ success: false, error: 'Invalid user ID format' });
    }

    // Не редактор — только своё имя (TZ_CONTACTS_ACCESS_AND_MESSAGING §2)
    if (!isEditor) {
      if (!self || comment !== undefined) {
        return res.status(403).json({ success: false, error: 'Правка контактов доступна только редактору' });
      }
      if ([email, phone, telegram, wallet, link, is_blocked, preferred_language, language].some((v) => v !== undefined)) {
        return res.status(403).json({
          success: false,
          error: 'Идентификаторы, язык, блок и ссылки доступны только редактору'
        });
      }

      const personalPayload = {};
      if (name !== undefined) {
        personalPayload.displayName = name;
      } else if (first_name !== undefined || last_name !== undefined) {
        personalPayload.displayName = [first_name, last_name]
          .filter((x) => x != null && String(x).trim() !== '')
          .join(' ')
          .trim();
      }
      if (comment !== undefined) {
        personalPayload.comment = comment;
      }

      if (self && (name !== undefined || first_name !== undefined || last_name !== undefined)) {
        const selfFields = [];
        const selfValues = [];
        let sidx = 1;
        if (name !== undefined) {
          const nameParts = String(name || '').trim().split(' ');
          const firstName = nameParts[0] || '';
          const lastName = nameParts.slice(1).join(' ') || '';
          selfFields.push(`first_name_encrypted = encrypt_text($${sidx++}, $${sidx++})`);
          selfValues.push(firstName, encryptionKey);
          selfFields.push(`last_name_encrypted = encrypt_text($${sidx++}, $${sidx++})`);
          selfValues.push(lastName, encryptionKey);
        } else {
          if (first_name !== undefined) {
            selfFields.push(`first_name_encrypted = encrypt_text($${sidx++}, $${sidx++})`);
            selfValues.push(first_name, encryptionKey);
          }
          if (last_name !== undefined) {
            selfFields.push(`last_name_encrypted = encrypt_text($${sidx++}, $${sidx++})`);
            selfValues.push(last_name, encryptionKey);
          }
        }
        if (selfFields.length) {
          selfValues.push(userIdNum);
          await db.query(`UPDATE users SET ${selfFields.join(', ')} WHERE id = $${sidx}`, selfValues);
          try {
            require('../services/contactSearchIndexService').rebuildUserSafe(userIdNum);
          } catch (_) { /* ignore */ }
        }
        delete personalPayload.displayName;
      }

      if (!Object.keys(personalPayload).length) {
        if (self && (name !== undefined || first_name !== undefined || last_name !== undefined)) {
          broadcastContactsUpdate();
          return res.json({ success: true, message: 'Пользователь обновлен' });
        }
        return res.status(400).json({ success: false, error: 'Нет данных для обновления' });
      }

      await contactViewerFieldsService.upsertFields(viewerId, userIdNum, personalPayload, encryptionKey);
      broadcastContactsUpdate();
      return res.json({ success: true, message: 'Пользователь обновлен' });
    }

    if (email !== undefined || phone !== undefined || telegram !== undefined || wallet !== undefined) {
      if (isSelfContact(req, userIdNum)) {
        if (email !== undefined) {
          return res.status(400).json({ success: false, error: SELF_EMAIL_VERIFY_REQUIRED });
        }
        if (telegram !== undefined) {
          return res.status(400).json({ success: false, error: SELF_TELEGRAM_VERIFY_REQUIRED });
        }
      }
      const identityService = require('../services/identity-service');
      const identityResult = await withPrimaryEmailLog(req, userIdNum, () =>
        identityService.updateContactIdentities(userIdNum, {
          email,
          phone,
          telegram,
          wallet,
        })
      );
      if (!identityResult.success) {
        return res.status(400).json({ success: false, error: identityResult.error });
      }
      identityUpdated = true;
    }

    // Обработка поля name - разбиваем на first_name и last_name
    if (name !== undefined) {
      const nameParts = name.trim().split(' ');
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';
      fields.push(`first_name_encrypted = encrypt_text($${idx++}, $${idx++})`);
      values.push(firstName);
      values.push(encryptionKey);
      fields.push(`last_name_encrypted = encrypt_text($${idx++}, $${idx++})`);
      values.push(lastName);
      values.push(encryptionKey);
    } else {
      if (first_name !== undefined) {
        fields.push(`first_name_encrypted = encrypt_text($${idx++}, $${idx++})`);
        values.push(first_name);
        values.push(encryptionKey);
      }
      if (last_name !== undefined) {
        fields.push(`last_name_encrypted = encrypt_text($${idx++}, $${idx++})`);
        values.push(last_name);
        values.push(encryptionKey);
      }
    }

    // Обработка поля language (alias для preferred_language)
    const languageToUpdate = language !== undefined ? language : preferred_language;
    if (languageToUpdate !== undefined) {
      fields.push(`preferred_language = $${idx++}`);
      values.push(JSON.stringify(languageToUpdate));
    }
    if (is_blocked !== undefined) {
      fields.push(`is_blocked = $${idx++}`);
      values.push(is_blocked);
      if (is_blocked) {
        fields.push(`blocked_at = NOW()`);
      } else {
        fields.push(`blocked_at = NULL`);
      }
    }
    if (comment !== undefined) {
      // CRM-комментарий принадлежит списку текущего редактора, а не профилю контакта.
      await contactViewerFieldsService.upsertFields(
        viewerId,
        userIdNum,
        { comment },
        encryptionKey
      );
    }
    if (link !== undefined) {
      // Legacy PATCH link → primary website identity (syncs crm_link)
      const identityService = require('../services/identity-service');
      const raw = link == null ? '' : String(link).trim();
      if (!raw) {
        const webs = await identityService.listIdentitiesRaw(userIdNum, 'website');
        for (const w of webs) {
          await identityService.deleteContactIdentityRow(userIdNum, w.id);
        }
      } else {
        const validation = identityService.validateContactIdentityValue('website', raw);
        if (!validation.valid) {
          return res.status(400).json({ success: false, error: validation.error });
        }
        const primary = await identityService.findPrimaryIdentity(userIdNum, 'website');
        if (primary) {
          const upd = await identityService.updateContactIdentityRow(userIdNum, primary.id, {
            value: validation.value
          });
          if (!upd.success) {
            return res.status(400).json({ success: false, error: upd.error });
          }
        } else {
          const add = await identityService.addContactIdentity(userIdNum, 'website', validation.value, {
            makePrimary: true,
            label: ''
          });
          if (!add.success) {
            return res.status(400).json({ success: false, error: add.error });
          }
        }
      }
    }

    if (!fields.length && !identityUpdated && comment === undefined && link === undefined) {
      return res.status(400).json({ success: false, error: 'Нет данных для обновления' });
    }

    if (fields.length) {
      const sql = `UPDATE users SET ${fields.join(', ')} WHERE id = $${idx}`;
      values.push(userIdNum);
      await db.query(sql, values);
    }

    if (fields.length || identityUpdated) {
      try {
        require('../services/contactSearchIndexService').rebuildUserSafe(userIdNum);
      } catch (_) { /* ignore */ }
    }

    broadcastContactsUpdate();
    res.json({ success: true, message: 'Пользователь обновлен' });
  } catch (e) {
    logger.error('Ошибка обновления пользователя:', e);
    res.status(500).json({ success: false, error: 'Ошибка обновления пользователя' });
  }
});

router.post('/:id/files', requireAuth, requireEditContactsScoped(), (req, res, next) => {
  contactFilesUpload.single('file')(req, res, (err) => {
    if (err) {
      const status = err instanceof multer.MulterError ? 400 : errorStatus(err);
      if (status >= 500) logger.error('[users/:id/files] multer error:', err);
      return res.status(status).json({ success: false, error: publicErrorMessage(err, 'Ошибка загрузки файла', status) });
    }
    next();
  });
}, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const viewerId = req.user?.id || req.session?.userId;
    const accessResolver = require('../services/accessResolverService');
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' });
    }
    const allowed = await accessResolver.canEditContact(req.viewerAccess, userId, viewerId);
    if (!allowed) {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ success: false, error: 'Доступ к этому контакту запрещен' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Файл не получен' });
    }

    const contactViewerFilesService = require('../services/contactViewerFilesService');
    const file = await contactViewerFilesService.addFile(viewerId, userId, req.file);
    broadcastContactsUpdate();
    return res.json({ success: true, file });
  } catch (e) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    logger.error('[users/:id/files] upload error:', e);
    return res.status(500).json({ success: false, error: 'Ошибка загрузки файла' });
  }
});

router.get('/:id/files/:fileId', requireAuth, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const fileId = Number(req.params.fileId);
    const viewerId = Number(req.user?.id || req.session?.userId);
    if (![userId, fileId, viewerId].every((id) => Number.isInteger(id) && id > 0)) {
      return res.status(400).json({ success: false, error: 'Invalid file ID' });
    }

    const accessResolver = require('../services/accessResolverService');
    const viewerAccess = req.viewerAccess
      || await accessResolver.resolveAccess(viewerId);
    if (!await accessResolver.canViewContact(viewerAccess, userId, viewerId)) {
      return res.status(403).json({ success: false, error: 'Доступ к этому контакту запрещен' });
    }

    const contactViewerFilesService = require('../services/contactViewerFilesService');
    const file = await contactViewerFilesService.getFileForViewerContact(viewerId, userId, fileId);
    if (!file) {
      return res.status(404).json({ success: false, error: 'Файл не найден' });
    }

    let stat;
    try {
      stat = await fs.promises.stat(file.storedPath);
    } catch {
      return res.status(404).json({ success: false, error: 'Файл не найден' });
    }
    if (!stat.isFile()) {
      return res.status(404).json({ success: false, error: 'Файл не найден' });
    }

    setSafeMediaHeaders(res, {
      mime: file.mimeType,
      filename: file.originalName || 'attachment',
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(stat.size));
    const stream = fs.createReadStream(file.storedPath);
    stream.on('error', (error) => {
      logger.error('[users/:id/files/:fileId] stream error:', error);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    return stream.pipe(res);
  } catch (e) {
    logger.error('[users/:id/files/:fileId] download error:', e);
    return res.status(500).json({ success: false, error: 'Ошибка загрузки файла' });
  }
});

router.delete('/:id/files/:fileId', requireAuth, requireEditContactsScoped(), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const fileId = Number(req.params.fileId);
    const viewerId = req.user?.id || req.session?.userId;
    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(fileId) || fileId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid file ID' });
    }
    const accessResolver = require('../services/accessResolverService');
    const allowed = await accessResolver.canEditContact(req.viewerAccess, userId, viewerId);
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Доступ к этому контакту запрещен' });
    }
    const contactViewerFilesService = require('../services/contactViewerFilesService');
    const deleted = await contactViewerFilesService.deleteFile(viewerId, userId, fileId);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Файл не найден' });
    }
    broadcastContactsUpdate();
    return res.json({ success: true });
  } catch (e) {
    logger.error('[users/:id/files] delete error:', e);
    return res.status(500).json({ success: false, error: 'Ошибка удаления файла' });
  }
});

/** Убрать контакт из моего списка (не hard-delete users). */
router.post('/:id/unlink', requireAuth, requireEditContactsScoped(), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const viewerId = req.user?.id || req.session?.userId;
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' });
    }
    if (Number(userId) === Number(viewerId)) {
      return res.status(400).json({ success: false, error: 'Нельзя отвязать свой профиль' });
    }
    const accessResolver = require('../services/accessResolverService');
    if (accessResolver.isPlatformEditor(req.viewerAccess)) {
      return res.status(400).json({
        success: false,
        error: 'Редактору используйте полное удаление контакта; unlink — для своего списка'
      });
    }
    const contactProvenanceService = require('../services/contactProvenanceService');
    const result = await contactProvenanceService.unlinkFromViewerList(userId, viewerId);
    if (!result.unlinked) {
      return res.status(404).json({ success: false, error: 'Контакт не был в вашем списке' });
    }
    broadcastContactsUpdate();
    return res.json({ success: true, unlinked: true });
  } catch (e) {
    logger.error('unlink contact:', e);
    return res.status(500).json({ success: false, error: 'Ошибка отвязки контакта' });
  }
});

// POST /api/users/:id/revoke-identity-consent — снятие согласия канала = удаление identity / профиля
// Редактор (DELETE_USER_DATA) или сам пользователь на своём профиле; только при active granted.
router.post(
  '/:id/revoke-identity-consent',
  requireAuth,
  async (req, res) => {
    try {
      const userIdParam = req.params.id;
      if (String(userIdParam).startsWith('guest_')) {
        return res.status(400).json({ success: false, error: 'Гостевой контакт не поддерживается' });
      }
      const userId = Number(userIdParam);
      if (!Number.isFinite(userId)) {
        return res.status(400).json({ success: false, error: 'Invalid user ID' });
      }

      const sessionUserId = Number(req.session?.userId);
      const isSelf = Number.isFinite(sessionUserId) && sessionUserId === userId;

      let isEditor = false;
      try {
        const { getUserRole } = require('../middleware/permissions');
        const { hasPermission } = require('../shared/permissions');
        const role = await getUserRole(req);
        isEditor = hasPermission(role, PERMISSIONS.DELETE_USER_DATA);
      } catch (permErr) {
        console.warn('[revoke-identity-consent] role check:', permErr.message);
      }

      if (!isSelf && !isEditor) {
        return res.status(403).json({ success: false, error: 'Доступ запрещен' });
      }

      const provider = String(req.body?.provider || '').trim().toLowerCase();
      const result = await revokeIdentityConsent({
        userId,
        provider,
        privacyUrl: getPrivacyDocsUrlPath(),
      });
      if (!result.success) {
        return res.status(400).json(result);
      }
      broadcastContactsUpdate();
      return res.json(result);
    } catch (e) {
      console.error('[revoke-identity-consent]', e);
      return res.status(500).json({ success: false, error: 'Ошибка отзыва согласия' });
    }
  }
);

// POST /api/users/bulk-delete — пакетное удаление контактов
router.post('/bulk-delete', requireAuth, requirePermission(PERMISSIONS.DELETE_USER_DATA), async (req, res) => {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const numericIds = [];
    const guestParams = [];

    for (const raw of rawIds) {
      const s = String(raw);
      if (s.startsWith('guest_')) {
        guestParams.push(s);
      } else {
        const n = Number(s);
        if (Number.isInteger(n) && n > 0) numericIds.push(n);
      }
    }

    let guestDeleted = 0;
    if (guestParams.length) {
      const encryptionUtils = require('../utils/encryptionUtils');
      const encryptionKey = encryptionUtils.getEncryptionKey();
      for (const userIdParam of guestParams) {
        const guestId = parseInt(userIdParam.replace('guest_', ''), 10);
        if (Number.isNaN(guestId)) continue;
        const identifierResult = await db.getQuery()(
          `WITH decrypted_guest AS (
             SELECT id,
                    decrypt_text(identifier_encrypted, $2) as guest_identifier,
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
        if (!identifierResult.rows.length) continue;
        const { guest_identifier: guestIdentifier, channel: guestChannel } = identifierResult.rows[0];
        const deleteResult = await db.getQuery()(
          `DELETE FROM unified_guest_messages
           WHERE decrypt_text(identifier_encrypted, $2) = $1
             AND channel = $3`,
          [guestIdentifier, encryptionKey, guestChannel]
        );
        guestDeleted += deleteResult.rowCount || 0;
      }
    }

    const result = await deleteUsersByIds(numericIds);
    broadcastContactsUpdate();
    logger.info(`[users/bulk-delete] users=${result.deleted} guestsRows=${guestDeleted} asked=${rawIds.length}`);
    return res.json({
      success: true,
      deleted: result.deleted,
      guestRowsDeleted: guestDeleted,
      ids: result.ids,
    });
  } catch (e) {
    logger.error('[users/bulk-delete]', e);
    return res.status(500).json({ success: false, error: 'Ошибка удаления контактов' });
  }
});

// DELETE /api/users/:id — удалить контакт и все связанные данные
// Удаление пользователя
router.delete('/:id', requireAuth, requirePermission(PERMISSIONS.DELETE_USER_DATA), async (req, res) => {
  const userIdParam = req.params.id;
  
  try {
    // Обработка гостевых контактов (guest_123)
    if (userIdParam.startsWith('guest_')) {
      const guestId = parseInt(userIdParam.replace('guest_', ''));
      
      if (isNaN(guestId)) {
        return res.status(400).json({ error: 'Invalid guest ID format' });
      }
      
      // Получаем ключ шифрования
      const encryptionUtils = require('../utils/encryptionUtils');
      const encryptionKey = encryptionUtils.getEncryptionKey();
      
      // Находим guest_identifier по guestId
      const identifierResult = await db.getQuery()(
        `WITH decrypted_guest AS (
          SELECT 
            id,
            decrypt_text(identifier_encrypted, $2) as guest_identifier,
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
      
      if (identifierResult.rows.length === 0) {
        return res.status(404).json({ error: 'Guest contact not found' });
      }
      
      const guestIdentifier = identifierResult.rows[0].guest_identifier;
      const guestChannel = identifierResult.rows[0].channel;
      
      // Удаляем все сообщения этого гостя
      const deleteResult = await db.getQuery()(
        `DELETE FROM unified_guest_messages 
         WHERE decrypt_text(identifier_encrypted, $2) = $1 
           AND channel = $3`,
        [guestIdentifier, encryptionKey, guestChannel]
      );
      
      broadcastContactsUpdate();
      return res.json({ success: true, deleted: deleteResult.rowCount });
    }
    
    // Обработка обычных пользователей
    const userId = Number(userIdParam);
    
    if (isNaN(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }
    
    const deletedCount = await deleteUserById(userId);
    
    if (deletedCount === 0) {
      return res.status(404).json({ success: false, deleted: 0, error: 'User not found' });
    }
    
    broadcastContactsUpdate();
    res.json({ success: true, deleted: deletedCount });
  } catch (e) {
    console.error('[DELETE] Ошибка при удалении:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// --- Получение ролей из базы данных (созданных через миграции) ---
router.get('/roles', requireAuth, async (req, res, next) => {
  try {
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();

    const sql = `
      SELECT 
        id,
        decrypt_text(name_encrypted, $1) as name,
        created_at
      FROM roles 
      ORDER BY id
    `;

    const result = await db.getQuery()(sql, [encryptionKey]);
    
    res.json({
      success: true,
      roles: result.rows
    });
  } catch (error) {
    console.error('[users/roles] Ошибка при получении ролей:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка при получении ролей'
    });
  }
});

// GET /api/users/me/preferences/:key — настройки текущего пользователя
router.get('/me/preferences/:key', requireAuth, async (req, res) => {
  try {
    const userId = req.session?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const preference = await getPreference(userId, req.params.key);
    return res.json({
      success: true,
      preference: preference
        ? { key: preference.key, value: preference.value }
        : { key: String(req.params.key || '').trim(), value: null }
    });
  } catch (error) {
    if (error instanceof PreferenceValidationError) {
      return res.status(error.status || 400).json({ success: false, error: error.message });
    }
    console.error('[users/me/preferences GET] Ошибка:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PUT /api/users/me/preferences/:key — сохранить настройки текущего пользователя
router.put('/me/preferences/:key', requireAuth, async (req, res) => {
  try {
    const userId = req.session?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    if (!Object.prototype.hasOwnProperty.call(req.body || {}, 'value')) {
      return res.status(400).json({ success: false, error: 'value is required' });
    }

    const preference = await setPreference(
      userId,
      req.params.key,
      req.body.value,
      req.body.metadata
    );

    return res.json({
      success: true,
      preference: { key: preference.key, value: preference.value }
    });
  } catch (error) {
    if (error instanceof PreferenceValidationError) {
      return res.status(error.status || 400).json({ success: false, error: error.message });
    }
    console.error('[users/me/preferences PUT] Ошибка:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

const PRIMARY_EMAIL_CODE_PROVIDER = 'email_primary';

// POST /api/users/me/notify-messages-email { enabled } — уведомления о новых сообщениях на почту (TZ_CONTACTS_ACCESS_AND_MESSAGING §4.1)
router.post('/me/notify-messages-email', requireAuth, async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.session?.userId);
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ success: false, error: 'enabled должен быть true или false' });
    }
    await db.getQuery()('UPDATE users SET notify_messages_email = $1 WHERE id = $2', [req.body.enabled, userId]);
    res.json({ success: true, enabled: req.body.enabled });
  } catch (e) {
    logger.error('[users/me/notify-messages-email] error:', e);
    res.status(500).json({ success: false, error: 'Не удалось сохранить настройку' });
  }
});

// POST /api/users/me/primary-email/request { identityId } — код на почту, которую делают основной
router.post('/me/primary-email/request', requireAuth, async (req, res) => {
  try {
    const userId = Number(req.session?.userId);
    const identityId = Number(req.body?.identityId);
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    if (!Number.isInteger(identityId) || identityId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid identity id' });
    }
    const row = await getIdentityRowMeta(userId, identityId);
    if (!row || row.provider !== 'email') {
      return res.status(404).json({ success: false, error: 'Почта не найдена в профиле' });
    }
    if (row.is_primary) {
      return res.status(400).json({ success: false, error: 'Эта почта уже основная' });
    }
    const verificationService = require('../services/verification-service');
    const emailAuth = require('../services/emailAuth');
    await verificationService.assertCanRequestCode(PRIMARY_EMAIL_CODE_PROVIDER, row.value);
    const code = await verificationService.createVerificationCode(PRIMARY_EMAIL_CODE_PROVIDER, row.value, userId);
    await emailAuth.sendVerificationCode(row.value, code);
    req.session.pendingPrimaryEmail = { identityId, email: row.value };
    await require('../services/session-service').saveSession(req.session);
    return res.json({ success: true, message: 'Код отправлен на выбранную почту' });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) logger.error('[users] primary-email request error:', error);
    return res.status(status).json({
      success: false,
      error: publicErrorMessage(error, 'Не удалось отправить код', status),
    });
  }
});

// POST /api/users/me/primary-email/verify { code }
router.post('/me/primary-email/verify', requireAuth, async (req, res) => {
  try {
    const userId = Number(req.session?.userId);
    const pending = req.session?.pendingPrimaryEmail;
    const code = String(req.body?.code || '').trim();
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    if (!pending?.email || !pending?.identityId) {
      return res.status(400).json({ success: false, error: 'Сначала запросите код' });
    }
    if (!code) return res.status(400).json({ success: false, error: 'Код подтверждения обязателен' });

    const verificationService = require('../services/verification-service');
    const check = await verificationService.verifyCode(code, PRIMARY_EMAIL_CODE_PROVIDER, pending.email);
    if (!check.valid) {
      return res.status(400).json({ success: false, error: check.message || 'Неверный код подтверждения' });
    }

    const row = await getIdentityRowMeta(userId, pending.identityId);
    if (!row || row.provider !== 'email' || row.value !== pending.email) {
      delete req.session.pendingPrimaryEmail;
      return res.status(400).json({ success: false, error: 'Почта больше не в профиле' });
    }

    const identityService = require('../services/identity-service');
    const before = await identityService.getPrimaryIdentityValue(userId, 'email');
    const result = await identityService.setPrimaryIdentity(userId, pending.identityId);
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    if (before !== pending.email) {
      await identityService.logIdentityChange({
        userId,
        action: 'primary_changed',
        oldValue: before,
        newValue: pending.email,
        actorId: userId,
        viaCode: true,
      });
    }
    req.session.email = pending.email;
    delete req.session.pendingPrimaryEmail;
    await require('../services/session-service').saveSession(req.session);

    broadcastContactsUpdate();
    const payload = await identityService.buildContactIdentityPayload(userId);
    return res.json({ success: true, ...payload });
  } catch (error) {
    logger.error('[users] primary-email verify error:', error);
    return res.status(500).json({ success: false, error: 'Не удалось сменить основную почту' });
  }
});

// POST /api/users/create — создать контакт (редактор: все; user/readonly: own + provenance)
router.post('/create', requireAuth, requireEditContactsScoped(), async (req, res) => {
  try {
    const contactCreateService = require('../services/contactCreateService');
    const result = await contactCreateService.createContact(req.body || {}, {
      creatorId: req.session?.userId || req.user?.id,
      creatorAccess: req.viewerAccess,
    });
    res.json({ success: true, ...result });
  } catch (e) {
    const status = errorStatus(e);
    if (status < 500) {
      return res.status(status).json({ success: false, error: e.message });
    }
    logger.error('Ошибка создания контакта:', e);
    res.status(500).json({ success: false, error: 'Ошибка создания контакта' });
  }
});

// Identity rows: add / update / delete / set primary (email & phone)
router.post('/:id/identities', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' });
    }
    const provider = String(req.body?.provider || '').toLowerCase();
    const value = req.body?.value;
    const label = req.body?.label;
    const makePrimary = Boolean(req.body?.is_primary || req.body?.makePrimary);
    if (isSelfContact(req, userId) && provider === 'email') {
      return res.status(400).json({ success: false, error: SELF_EMAIL_VERIFY_REQUIRED });
    }
    const identityService = require('../services/identity-service');
    const result = await withPrimaryEmailLog(req, userId, () =>
      identityService.addContactIdentity(userId, provider, value, {
        label,
        makePrimary
      })
    );
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    broadcastContactsUpdate();
    const payload = await identityService.buildContactIdentityPayload(userId);
    return res.json({ success: true, identity: result.identity, ...payload });
  } catch (error) {
    logger.error('[users] POST identities error:', error);
    return res.status(500).json({ success: false, error: 'Ошибка добавления контактных данных' });
  }
});

router.patch('/:id/identities/:identityId', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const identityId = Number(req.params.identityId);
    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(identityId) || identityId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }
    const identityService = require('../services/identity-service');
    const makePrimary = req.body?.is_primary === true;
    if (isSelfContact(req, userId) && (req.body?.value !== undefined || makePrimary)) {
      const row = await getIdentityRowMeta(userId, identityId);
      if (row?.provider === 'email') {
        if (req.body?.value !== undefined) {
          return res.status(400).json({ success: false, error: SELF_EMAIL_VERIFY_REQUIRED });
        }
        if (!row.is_primary) {
          return res.status(400).json({ success: false, error: SELF_PRIMARY_EMAIL_CODE_REQUIRED });
        }
      }
    }
    const result = await withPrimaryEmailLog(req, userId, () =>
      identityService.updateContactIdentityRow(userId, identityId, {
        value: req.body?.value,
        label: req.body?.label,
        is_primary: makePrimary ? true : undefined
      })
    );
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    broadcastContactsUpdate();
    const payload = await identityService.buildContactIdentityPayload(userId);
    return res.json({ success: true, identity: result.identity, ...payload });
  } catch (error) {
    logger.error('[users] PATCH identity error:', error);
    return res.status(500).json({ success: false, error: 'Ошибка обновления контактных данных' });
  }
});

router.delete('/:id/identities/:identityId', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const identityId = Number(req.params.identityId);
    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(identityId) || identityId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }
    const identityService = require('../services/identity-service');
    if (isSelfContact(req, userId)) {
      const row = await getIdentityRowMeta(userId, identityId);
      if (row?.provider === 'email' && row.is_primary) {
        return res.status(400).json({ success: false, error: SELF_PRIMARY_EMAIL_DELETE_FORBIDDEN });
      }
    }
    const result = await withPrimaryEmailLog(req, userId, () =>
      identityService.deleteContactIdentityRow(userId, identityId)
    );
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    broadcastContactsUpdate();
    const payload = await identityService.buildContactIdentityPayload(userId);
    return res.json({ success: true, ...payload });
  } catch (error) {
    logger.error('[users] DELETE identity error:', error);
    return res.status(500).json({ success: false, error: 'Ошибка удаления контактных данных' });
  }
});

// GET /api/users/:id/identity-changes — история основной почты (редактор)
router.get('/:id/identity-changes', requireAuth, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' });
    }
    const access = await loadViewerAccess(req);
    const accessResolver = require('../services/accessResolverService');
    if (!accessResolver.isPlatformEditor(access)) {
      return res.status(403).json({ success: false, error: 'Доступно только редактору' });
    }
    const identityService = require('../services/identity-service');
    const items = await identityService.listIdentityChanges(userId, req.query?.limit);
    return res.json({ success: true, items });
  } catch (error) {
    logger.error('[users] GET identity-changes error:', error);
    return res.status(500).json({ success: false, error: 'Ошибка загрузки истории' });
  }
});

// Получить пользователя по id
// Получение деталей конкретного контакта
router.get('/:id', requireAuth, requireViewContactsOrSelf, async (req, res, next) => {
  const userId = req.params.id;

  // Получаем ключ шифрования
  const fs = require('fs');
  const path = require('path');
  // Получаем ключ шифрования через унифицированную утилиту
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();

  try {
    const query = db.getQuery();
    const viewerId = req.user?.id || req.session?.userId;
    const accessResolver = require('../services/accessResolverService');
    // requirePermission уже положил access в req.viewerAccess — не дублируем balanceOf
    const viewerAccess = req.viewerAccess
      || await accessResolver.resolveAccess(viewerId);

    // Проверяем, это гостевой идентификатор (формат: guest_123)
    if (userId.startsWith('guest_')) {
      if (viewerAccess.dataScope !== 'global') {
        return res.status(403).json({ error: 'Доступ к гостевым контактам запрещен' });
      }
      const guestId = parseInt(userId.replace('guest_', ''));
      
      if (isNaN(guestId)) {
        return res.status(400).json({ error: 'Invalid guest ID format' });
      }
      
      const guestResult = await query(
        `WITH decrypted_guest AS (
          SELECT 
            id,
            decrypt_text(identifier_encrypted, $2) as guest_identifier,
            channel,
            created_at,
            user_id,
            metadata
          FROM unified_guest_messages
          WHERE user_id IS NULL
        )
        SELECT 
          id as guest_id,
          guest_identifier,
          channel,
          created_at,
          (SELECT MAX(created_at) FROM decrypted_guest dg2 WHERE dg2.guest_identifier = decrypted_guest.guest_identifier AND dg2.channel = decrypted_guest.channel) as last_message_at,
          (SELECT COUNT(*) FROM decrypted_guest dg2 WHERE dg2.guest_identifier = decrypted_guest.guest_identifier AND dg2.channel = decrypted_guest.channel) as message_count,
          metadata
        FROM decrypted_guest
        WHERE id = $1
        LIMIT 1`,
        [guestId, encryptionKey]
      );

      if (guestResult.rows.length === 0) {
        return res.status(404).json({ error: 'Guest contact not found' });
      }

      const guest = guestResult.rows[0];
      const rawId = guest.guest_identifier.replace(`${guest.channel}:`, '');
      const channelMap = {
        'web': '🌐',
        'telegram': '📱',
        'email': '✉️'
      };
      const icon = channelMap[guest.channel] || '👤';
      
      // Проверяем, есть ли кастомное имя в metadata
      let metadata = guest.metadata || {};
      if (typeof metadata === 'string') {
        try {
          metadata = JSON.parse(metadata);
        } catch (e) {
          metadata = {};
        }
      }
      
      // Формируем имя: сначала проверяем кастомное имя, затем генерируем автоматически
      let displayName;
      if (metadata.custom_name) {
        displayName = metadata.custom_name;
      } else if (guest.channel === 'email') {
        displayName = `${icon} ${rawId}`;
      } else if (guest.channel === 'telegram') {
        displayName = `${icon} Telegram (${rawId})`;
      } else {
        displayName = `${icon} Гость ${guestId}`;
      }

      return res.json({
        id: `guest_${guestId}`,
        guest_identifier: guest.guest_identifier,
        name: displayName,
        email: guest.channel === 'email' ? rawId : null,
        phone: null,
        telegram: guest.channel === 'telegram' ? rawId : null,
        wallet: null,
        created_at: guest.created_at,
        preferred_language: [],
        is_blocked: false,
        contact_type: 'guest',
        role: 'guest',
        guest_info: {
          channel: guest.channel,
          message_count: parseInt(guest.message_count),
          last_message_at: guest.last_message_at,
          raw_identifier: rawId
        }
      });
    }

    // Получаем пользователя (зарегистрированный)
    const userResult = await query('SELECT id, created_at, preferred_language, is_blocked, role, notify_messages_email FROM users WHERE id = $1', [userId]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const user = userResult.rows[0];

    const allowed = await accessResolver.canViewContact(viewerAccess, user.id, viewerId);
    // public_chat / private peer — карточка без CRM-scope (консультация по объявлению)
    const chatPeerOnly = !allowed && await accessResolver.isCardChatPeer(viewerId, user.id);
    if (!allowed && !chatPeerOnly) {
      return res.status(403).json({ error: 'Доступ к этому контакту запрещен' });
    }
    if (chatPeerOnly) {
      const cardsMap = await contactInboundLinkService.getCardsMap(viewerId, [user.id]);
      return res.json({
        id: user.id,
        name: null,
        role: user.role,
        contact_type: user.role === 'editor' || user.role === 'readonly' ? 'editor' : 'user',
        emails: [],
        phones: [],
        websites: [],
        crm_files: [],
        my_tag_ids: [],
        peer_only: true,
        inbound_card: cardsMap[user.id] || null,
      });
    }

    // Получаем идентификаторы (primary + списки email/phone); собеседнику из личных бесед — без них
    const identityService = require('../services/identity-service');
    const identityPayload = chatPeerOnly
      ? { emails: [], phones: [], websites: [] }
      : await identityService.buildContactIdentityPayload(userId);
    const identityMap = {
      email: identityPayload.email,
      phone: identityPayload.phone,
      website: identityPayload.website,
      telegram: identityPayload.telegram,
      wallet: identityPayload.wallet
    };
    // Получаем имя пользователя из зашифрованных полей
    const nameResult = await query('SELECT CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = \'\' THEN NULL ELSE decrypt_text(first_name_encrypted, $2) END as first_name, CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = \'\' THEN NULL ELSE decrypt_text(last_name_encrypted, $2) END as last_name FROM users WHERE id = $1', [userId, encryptionKey]);
    
    let fullName = null;
    if (nameResult.rows.length > 0) {
      const firstName = nameResult.rows[0].first_name || '';
      const lastName = nameResult.rows[0].last_name || '';
      fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || null;
    }
    
    res.json({
      id: user.id,
      name: fullName,
      email: identityPayload.email || null,
      phone: identityPayload.phone || null,
      website: identityPayload.website || null,
      emails: identityPayload.emails || [],
      phones: identityPayload.phones || [],
      websites: identityPayload.websites || [],
      telegram: identityPayload.telegram || null,
      wallet: identityPayload.wallet || null,
      created_at: user.created_at,
      preferred_language: user.preferred_language || [],
      is_blocked: user.is_blocked || false,
      ...(Number(user.id) === Number(viewerId) ? { notify_messages_email: user.notify_messages_email !== false } : {}),
      ...(await (async () => {
        const extrasMap = chatPeerOnly
          ? {}
          : await userContactFilesService.getContactExtrasMapForUserIds([Number(userId)], encryptionKey);
        const extras = extrasMap[Number(userId)] || { comment: null, link: null, files: [] };
        const contactViewerFilesService = require('../services/contactViewerFilesService');
        const filesMap = await contactViewerFilesService.getFilesMapForViewer(viewerId, [Number(userId)]);
        const payload = {
          crm_comment: extras.comment,
          crm_link: identityPayload.website || extras.link,
          crm_files: filesMap[Number(userId)] || []
        };
        const contactRow = {
          id: user.id,
          name: fullName,
          crm_comment: payload.crm_comment,
          crm_files: payload.crm_files,
          tag_ids: []
        };
        await contactViewerFieldsService.applyOverlayToContacts(
          viewerId,
          [contactRow],
          encryptionKey,
          { isPlatformEditor: accessResolver.isPlatformEditor(viewerAccess) }
        );
        payload.crm_comment = contactRow.crm_comment;
        payload.crm_files = contactRow.crm_files;
        const my_tag_ids = await contactViewerTagsService.getMyTagIdsForContact(viewerId, Number(userId));
        return {
          ...payload,
          name: contactRow.name,
          system_name: contactRow.system_name,
          my_tag_ids
        };
      })()),
      ...(await (async () => {
        try {
          const items = chatPeerOnly ? [] : await listConsentsForUser(userId);
          return {
            consents: buildConsentsPayload(
              items,
              identityMap.wallet || null,
              getPrivacyDocsUrlPath()
            ),
          };
        } catch (consentErr) {
          console.warn('[users/:id] consents:', consentErr.message);
          return {
            consents: buildConsentsPayload([], identityMap.wallet || null, getPrivacyDocsUrlPath()),
          };
        }
      })())
    });
  } catch (e) {
    logger.error('[users/:id] error:', e);
    res.status(500).json({ error: 'Ошибка получения пользователя' });
  }
});

// POST /api/users
router.post('/', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  const { first_name, last_name, preferred_language } = req.body;
  
  // Получаем ключ шифрования
  const encryptionUtils = require('../utils/encryptionUtils');
  const encryptionKey = encryptionUtils.getEncryptionKey();
  
  // Используем централизованную систему ролей

  try {
    const result = await db.getQuery()(
      `INSERT INTO users (first_name_encrypted, last_name_encrypted, preferred_language, role, created_at)
       VALUES (encrypt_text($1, $5), encrypt_text($2, $5), $3, $4, NOW()) RETURNING *`,
      [first_name, last_name, JSON.stringify(preferred_language || []), ROLES.USER, encryptionKey]
    );
    broadcastContactsUpdate();
    res.json({ success: true, user: result.rows[0] });
  } catch (e) {
    logger.error('[users] POST / error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// Фоновый импорт контактов (job + прогресс)
router.post('/import-jobs', requireAuth, requireImportContacts(), async (req, res) => {
  try {
    const contactImportJobService = require('../services/contactImportJobService');
    const contacts = Array.isArray(req.body) ? req.body : req.body?.contacts;
    const job = await contactImportJobService.startImportJob({
      contacts,
      requestedBy: req.user?.id || req.session?.userId || null
    });
    res.status(202).json({ success: true, job });
  } catch (e) {
    const status = errorStatus(e);
    logger.error('[users/import-jobs]', e);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка запуска импорта' : e.message });
  }
});

router.get('/import-jobs/:id', requireAuth, requireImportContacts(), async (req, res) => {
  try {
    const contactImportJobService = require('../services/contactImportJobService');
    const job = await contactImportJobService.getJob(req.params.id);
    if (!job) return res.status(404).json({ success: false, error: 'Job not found' });
    const accessResolver = require('../services/accessResolverService');
    const viewerId = req.user?.id || req.session?.userId;
    const access = req.viewerAccess || await accessResolver.resolveAccess(viewerId);
    if (!accessResolver.canViewImportJob(access, job, viewerId)) {
      return res.status(403).json({ success: false, error: 'Доступ к задаче импорта запрещен' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, job });
  } catch (e) {
    logger.error('[users/import-jobs/:id]', e);
    res.status(500).json({ success: false, error: 'Ошибка получения задачи импорта' });
  }
});

router.post('/import-jobs/:id/cancel', requireAuth, requireImportContacts(), async (req, res) => {
  try {
    const contactImportJobService = require('../services/contactImportJobService');
    const existing = await contactImportJobService.getJob(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: 'Job not found' });
    const accessResolver = require('../services/accessResolverService');
    const viewerId = req.user?.id || req.session?.userId;
    const access = req.viewerAccess || await accessResolver.resolveAccess(viewerId);
    if (!accessResolver.canViewImportJob(access, existing, viewerId)) {
      return res.status(403).json({ success: false, error: 'Доступ к задаче импорта запрещен' });
    }
    const job = await contactImportJobService.cancelJob(req.params.id);
    res.json({ success: true, job });
  } catch (e) {
    const status = e.message === 'Job not found' ? 404 : 500;
    logger.error('[users/import-jobs/:id/cancel]', e);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка отмены импорта' : 'Job not found' });
  }
});

// Совместимость: старый POST /import → тот же фоновый job (202)
router.post('/import', requireAuth, requireImportContacts(), async (req, res) => {
  try {
    const contactImportJobService = require('../services/contactImportJobService');
    const contacts = Array.isArray(req.body) ? req.body : req.body?.contacts;
    const job = await contactImportJobService.startImportJob({
      contacts,
      requestedBy: req.user?.id || req.session?.userId || null
    });
    res.status(202).json({ success: true, job });
  } catch (e) {
    const status = errorStatus(e);
    logger.error('[users/import]', e);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка запуска импорта' : e.message });
  }
});

// --- Работа с тегами перенесена в /api/tags ---
// Используйте следующие endpoints:
// PATCH /api/tags/user/:id — установить теги пользователю
// GET /api/tags/user/:id — получить теги пользователя  
// DELETE /api/tags/user/:id/tag/:tagId — удалить тег у пользователя
// POST /api/tags/user/:id/multirelations — массовое обновление тегов


module.exports = router;
