/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Кэш прав на действия для текущей роли (overlay над PERMISSIONS_MAP).
 */

import { computed, ref } from 'vue';
import api from '@/api/axios';
import {
  roleKeyForActions,
  cloneDefaultActions,
  hasActionPermission
} from '@/shared/roleActionCaps.js';
import { hasPermission as hasPermissionDefault } from '@/shared/permissions.js';
import {
  userId as sessionUserId,
  isAuthenticated as sessionAuthenticated,
  userAccessLevel as sessionAccessLevel
} from '@/composables/useAuth';

const actions = ref(null);
const role = ref('guest');
const loaded = ref(false);
let inflight = null;

function sessionFallbackRole() {
  if (!sessionAuthenticated?.value) return 'guest';
  const level = String(sessionAccessLevel?.value?.level || '').toLowerCase();
  if (level === 'editor' || level === 'readonly' || level === 'user') return level;
  return sessionUserId?.value ? 'user' : 'guest';
}

export function invalidateActionAccess() {
  actions.value = null;
  loaded.value = false;
  inflight = null;
}

export async function ensureActionAccessLoaded(force = false) {
  if (!force && loaded.value && actions.value) {
    return { role: role.value, actions: actions.value };
  }
  if (!force && inflight) return inflight;

  inflight = (async () => {
    try {
      // Ждёт guard роутера: при подвисшем API — дефолты роли, а не бесконечная загрузка
      const { data } = await api.get('/settings/my-action-access', {
        headers: { 'Cache-Control': 'no-store' },
        timeout: 5000
      });
      if (data?.success && data.data?.actions) {
        role.value = roleKeyForActions(data.data.role);
        actions.value = data.data.actions;
      } else {
        const key = sessionFallbackRole();
        role.value = key;
        actions.value = cloneDefaultActions(key);
      }
    } catch (err) {
      console.warn('[useActionAccess] fallback defaults', err?.message || err);
      const key = sessionFallbackRole();
      role.value = key;
      actions.value = cloneDefaultActions(key);
    } finally {
      loaded.value = true;
      inflight = null;
    }
    return { role: role.value, actions: actions.value };
  })();

  return inflight;
}

export async function syncActionAccessRole(nextRole) {
  const key = roleKeyForActions(nextRole);
  if (loaded.value && role.value === key && actions.value) {
    return { role: role.value, actions: actions.value };
  }
  invalidateActionAccess();
  return ensureActionAccessLoaded(true);
}

export function hasActionAccess(permission) {
  if (actions.value) {
    return hasActionPermission(actions.value, permission);
  }
  // До загрузки overlay — роль сессии, не guest по умолчанию
  return hasPermissionDefault(sessionFallbackRole(), permission);
}

export function useActionAccess() {
  return {
    role: computed(() => role.value),
    actions: computed(() => actions.value),
    loaded: computed(() => loaded.value),
    ensureActionAccessLoaded,
    invalidateActionAccess,
    syncActionAccessRole,
    hasActionAccess
  };
}
