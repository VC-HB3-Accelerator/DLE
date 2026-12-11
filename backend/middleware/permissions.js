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

const logger = require('../utils/logger');
const roleActionCapabilitiesService = require('../services/roleActionCapabilitiesService');

/**
 * Получить роль пользователя из сессии
 * @param {Object} req - Express request
 * @returns {Promise<string>} - Роль: 'guest', 'user', 'readonly', 'editor'
 */
async function getUserRole(req) {
  const userId = req.session?.userId;
  if (!userId) {
    return 'guest';
  }

  try {
    // Уже посчитали в этом запросе (requirePermission / loadViewerAccess) — не второй RPC
    if (req.viewerAccess?.role) {
      return req.viewerAccess.role || 'user';
    }
    const accessResolver = require('../services/accessResolverService');
    // Мутации (не GET/HEAD) — свежий balanceOf; чтение UI — короткий кэш
    const method = String(req.method || 'GET').toUpperCase();
    const fresh = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    const access = await accessResolver.resolveAccess(userId, { fresh });
    req.viewerAccess = access;
    return access.role || 'user';
  } catch (error) {
    logger.error('[Permissions] Error getting user role:', error);
    return 'user';
  }
}

/**
 * Middleware: Требует конкретное право доступа
 * @param {string} permission - Требуемое право
 * @returns {Function} Express middleware
 */
function requirePermission(permission) {
  return async (req, res, next) => {
    try {
      const role = await getUserRole(req);
      
      if (!(await roleActionCapabilitiesService.roleHasPermission(role, permission))) {
        logger.warn(`[Permissions] Access denied: ${role} tried to access ${permission}`);
        return res.status(403).json({ 
          error: 'Доступ запрещен',
          required: permission,
          yourRole: role
        });
      }
      
      // Сохраняем роль в req для использования в route handlers
      req.userRole = role;
      next();
    } catch (error) {
      logger.error('[Permissions] Error checking permission:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

/**
 * Middleware: Требует хотя бы одно из прав
 * @param {Array<string>} permissions - Список прав (достаточно одного)
 * @returns {Function} Express middleware
 */
function requireAnyPermission(permissions) {
  return async (req, res, next) => {
    try {
      const role = await getUserRole(req);
      let allowed = false;
      for (const permission of permissions) {
        if (await roleActionCapabilitiesService.roleHasPermission(role, permission)) {
          allowed = true;
          break;
        }
      }
      
      if (!allowed) {
        logger.warn(`[Permissions] Access denied: ${role} tried to access any of [${permissions.join(', ')}]`);
        return res.status(403).json({ 
          error: 'Доступ запрещен',
          required: permissions,
          yourRole: role
        });
      }
      
      req.userRole = role;
      next();
    } catch (error) {
      logger.error('[Permissions] Error checking permissions:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

/**
 * Middleware: Проверяет право в route handler (не блокирует запрос)
 * Добавляет req.hasPermission() для использования в контроллере
 */
function attachPermissionChecker(req, res, next) {
  getUserRole(req).then(async (role) => {
    req.userRole = role;
    const actions = await roleActionCapabilitiesService.getActionsForUi(role);
    req.hasPermission = (permission) => actions[permission] === true;
    next();
  }).catch((error) => {
    logger.error('[Permissions] Error attaching permission checker:', error);
    req.userRole = 'guest';
    req.hasPermission = () => false;
    next();
  });
}

function requestWantsFreshAccess(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

async function loadViewerAccess(req) {
  const userId = req.session?.userId || req.user?.id;
  if (!userId) return null;
  const accessResolver = require('../services/accessResolverService');
  return accessResolver.resolveAccess(userId, { fresh: requestWantsFreshAccess(req) });
}

function requireViewerAccess() {
  return async (req, res, next) => {
    try {
      if (!req.session?.userId) {
        return res.status(401).json({ error: 'Требуется аутентификация' });
      }
      const access = await loadViewerAccess(req);
      req.viewerAccess = access;
      req.userRole = access?.role || await getUserRole(req);
      next();
    } catch (error) {
      logger.error('[Permissions] requireViewerAccess:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

function requireImportContacts() {
  return async (req, res, next) => {
    try {
      const access = await loadViewerAccess(req);
      if (!access) {
        return res.status(401).json({ error: 'Требуется аутентификация' });
      }
      const accessResolver = require('../services/accessResolverService');
      if (!accessResolver.canImportContacts(access)) {
        return res.status(403).json({ error: 'Доступ запрещен', required: 'import_own_contacts|edit_contacts' });
      }
      req.viewerAccess = access;
      req.userRole = access.role;
      next();
    } catch (error) {
      logger.error('[Permissions] requireImportContacts:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

function requireEditContactsScoped() {
  return async (req, res, next) => {
    try {
      const access = await loadViewerAccess(req);
      if (!access) {
        return res.status(401).json({ error: 'Требуется аутентификация' });
      }
      const accessResolver = require('../services/accessResolverService');
      if (!accessResolver.canEditContacts(access)) {
        return res.status(403).json({ error: 'Доступ запрещен', required: 'edit_contacts|manage_own_contacts|edit_domain_contacts' });
      }
      req.viewerAccess = access;
      req.userRole = access.role;
      next();
    } catch (error) {
      logger.error('[Permissions] requireEditContactsScoped:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

function requireBroadcastScoped() {
  return async (req, res, next) => {
    try {
      const access = await loadViewerAccess(req);
      if (!access) {
        return res.status(401).json({ error: 'Требуется аутентификация' });
      }
      const accessResolver = require('../services/accessResolverService');
      if (!accessResolver.canBroadcast(access)) {
        return res.status(403).json({ error: 'Доступ запрещен', required: 'broadcast|broadcast_own_contacts' });
      }
      req.viewerAccess = access;
      req.userRole = access.role;
      next();
    } catch (error) {
      logger.error('[Permissions] requireBroadcastScoped:', error);
      res.status(500).json({ error: 'Ошибка проверки прав доступа' });
    }
  };
}

module.exports = {
  getUserRole,
  requirePermission,
  requireAnyPermission,
  attachPermissionChecker,
  requireViewerAccess,
  requireImportContacts,
  requireEditContactsScoped,
  requireBroadcastScoped,
  loadViewerAccess,
  requestWantsFreshAccess,
};
