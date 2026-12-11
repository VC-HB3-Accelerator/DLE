/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Проверка поля `permission` инструмента по роли пользователя.
 * Не зависит от HTTP-запроса: нужна и фоновой задаче после перезапуска.
 */

function canForUser(userId) {
  let rolePromise = null;
  return async (permissionKey) => {
    const { PERMISSIONS } = require('/app/shared/permissions');
    const permission = PERMISSIONS[permissionKey];
    if (!permission || !userId) return false;
    // Инструменты оркестратора меняют данные — свежий баланс
    rolePromise = rolePromise || require('./accessResolverService')
      .resolveAccess(userId, { fresh: true })
      .then((access) => access.role || 'user');
    try {
      const capabilities = require('./roleActionCapabilitiesService');
      return await capabilities.roleHasPermission(await rolePromise, permission);
    } catch {
      return false;
    }
  };
}

module.exports = { canForUser };
