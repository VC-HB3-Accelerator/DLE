/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Матрица видимости экранов/блоков по ролям ОС.
 * guest — без входа; user — вошёл, токенов нет; readonly/editor — по токенам.
 * Не заменяет PERMISSIONS_MAP.
 */

const SCREEN_ROLES = Object.freeze(["guest", "user", "readonly", "editor"]);

/** Редактор не может закрыть себе страницу матрицы — иначе lock-out. */
const EDITOR_LOCKED_SCREENS = Object.freeze(["/settings/security/roles"]);
const GUEST_DEMO_HUB_SCREENS = Object.freeze([
  "/demo/contacts",
  "/demo/tables",
  "/demo/vds",
  "/demo/ai",
  "/demo/security",
  "/demo/sidebar",
  "/demo/sidebar/text",
  "/demo/sidebar/languages",
  "/demo/sidebar/auth",
  "/demo/sidebar/buttons",
  "/demo/updates",
]);

/**
 * Все управляемые экраны/блоки (path-префиксы / паттерны с :param).
 * Группы — только для UI на /settings/security/roles.
 */
const SCREEN_GROUPS = Object.freeze([
  {
    id: "nav",
    keys: Object.freeze([
      "/",
      "/obyavleniya",
      "/obyavleniya/feed-settings",
      "/obyavleniya/my-subscriptions",
      "/obyavleniya/drafts",
      "/management",
      "/store",
    ]),
  },
  {
    id: "guest_demo",
    keys: Object.freeze([
      "/demo/contacts",
      "/demo/tables",
      "/demo/vds",
      "/demo/ai",
      "/demo/security",
      "/demo/sidebar",
      "/demo/sidebar/text",
      "/demo/sidebar/languages",
      "/demo/sidebar/auth",
      "/demo/sidebar/buttons",
      "/demo/updates",
    ]),
  },
  {
    id: "management",
    keys: Object.freeze([
      "/management/dle",
      "/management/dle-blocks",
      "/management/create-proposal",
      "/management/proposals",
      "/management/modules",
      "/management/analytics",
      "/management/history",
      "/management/settings",
      "/management/add-module",
      "/management/remove-module",
      "/management/transfer-tokens",
      "/management/module-bridge-op",
      "/management/treasury-bridge-op",
      "/management/dle-core-op",
    ]),
  },
  {
    id: "crm_hub",
    keys: Object.freeze([
      "/contacts-list",
      "/content",
      "/vds",
      "/tables",
      "/groups",
      "/crm/store",
    ]),
  },
  {
    id: "contacts",
    keys: Object.freeze([
      "/contacts-list/parser",
      "/contacts-list/broadcast",
      "/contacts-list/broadcast/agent",
      "/contacts-list/broadcast/analytics",
      "/contacts-list/broadcast/history",
      "/contacts/:id",
      "/contacts/:id/profile",
      "/contacts/:id/orders",
      "/contacts/:id/cart",
      "/contacts/:id/conference",
      "/contacts/:id/conference/create",
      "/contacts/:id/conference/agent",
      "/contacts/:id/conference/live/:sessionId",
      "/contacts/:id/delete",
      "/conferences",
      "/conferences/schedule",
      "/conferences/:sessionId",
      "/conferences/:sessionId/agent",
      "/conferences/:sessionId/live",
      "/admin-chat/:adminId",
      "/personal-messages",
      "/personal-calls",
      "/inbound-calls",
      "/contacts-list/calls/calendar",
      "/book-call",
      "/conference/join",
      "/conference/live/:sessionId",
    ]),
  },
  {
    id: "content",
    keys: Object.freeze([
      "/content/create",
      "/content/moderation",
      "/content/traffic",
      "/content/published",
      "/content/published/:slug",
      "/content/internal",
      "/content/templates",
      "/content/settings",
      "/content/system-messages/table",
      "/content/media",
      "/content/store",
      "/content/store/settings",
      "/content/store/sections",
      "/content/store/sections/new",
      "/content/store/sections/:id",
      "/content/store/product/new",
      "/content/store/product/:id",
      "/content/page/:id",
      "/public/page/:id",
    ]),
  },
  {
    id: "tables",
    keys: Object.freeze([
      "/tables/create",
      "/tables/:id",
      "/tables/:id/edit",
      "/tables/:id/delete",
    ]),
  },
  {
    id: "settings_hub",
    keys: Object.freeze([
      "/settings/ai",
      "/settings/security",
      "/settings/sidebar",
      "/settings/updates",
    ]),
  },
  {
    id: "settings_security",
    keys: Object.freeze([
      "/settings/security/rpc",
      "/settings/dle-v2-deploy",
      "/settings/security/auth",
      "/settings/security/database",
      "/settings/security/integrations",
      "/settings/security/integrations/api",
      "/settings/security/integrations/scan",
      "/settings/security/integrations/publish",
      "/settings/security/integrations/email",
      "/settings/security/integrations/telegram",
      "/settings/security/integrations/vpn",
      "/settings/security/roles",
    ]),
  },
  {
    id: "settings_sidebar",
    keys: Object.freeze([
      "/settings/sidebar/text",
      "/settings/sidebar/languages",
      "/settings/sidebar/auth",
      "/settings/sidebar/buttons",
      "/settings/sidebar/regions",
    ]),
  },
  {
    id: "settings_ai",
    keys: Object.freeze([
      "/settings/ai/openai",
      "/settings/ai/deepseek",
      "/settings/ai/qwencloud",
      "/settings/ai/grok",
      "/settings/ai/translation",
      "/settings/ai/ollama",
      "/settings/ai/rag",
      "/settings/ai/agent-access",
      "/settings/ai/voice-call",
      "/settings/ai/assistant",
      "/settings/ai/orchestrator",
      "/settings/ai/broadcast-agent",
      "/settings/ai/conference-agent",
      "/settings/ai/site-parser",
    ]),
  },
  {
    id: "settings_server",
    keys: Object.freeze(["/settings/interface/webssh"]),
  },
  {
    id: "store",
    keys: Object.freeze([
      "/store/cart",
      "/store/pay/:id",
      "/store/s/:slug",
      "/store/:id",
    ]),
  },
  {
    id: "other",
    keys: Object.freeze(["/obyavleniya/:slug", "/connect-wallet"]),
  },
]);

const SCREEN_KEYS = Object.freeze(SCREEN_GROUPS.flatMap((g) => g.keys));

function normalizePath(path) {
  const raw = String(path || "")
    .split("?")[0]
    .split("#")[0];
  if (!raw) return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  if (withSlash.length > 1 && withSlash.endsWith("/"))
    return withSlash.slice(0, -1);
  return withSlash;
}

function roleKeyForScreens(role) {
  const r = String(role || "")
    .trim()
    .toLowerCase();
  if (r === "user") return "user";
  if (r === "readonly") return "readonly";
  if (r === "editor") return "editor";
  return "guest";
}

function pathMatchesKey(path, key) {
  const pParts = normalizePath(path).split("/");
  const kParts = String(key).split("/");
  if (kParts.length > pParts.length) return false;
  for (let i = 0; i < kParts.length; i += 1) {
    const kp = kParts[i];
    const pp = pParts[i];
    if (kp.startsWith(":")) {
      if (!pp) return false;
      continue;
    }
    if (kp !== pp) return false;
  }
  return true;
}

function resolveScreenKey(path) {
  const p = normalizePath(path);
  let best = null;
  let bestLen = -1;
  for (const key of SCREEN_KEYS) {
    if (!pathMatchesKey(p, key)) continue;
    const len = String(key).split("/").length;
    if (len > bestLen) {
      best = key;
      bestLen = len;
    }
  }
  return best;
}

/** Дефолты гостя ≈ прежний hardcoded allowlist (ТЗ P2). */
function defaultGuestScreens() {
  const out = {};
  for (const key of SCREEN_KEYS) out[key] = false;

  const allowExactOrUnder = [
    "/",
    "/obyavleniya",
    "/obyavleniya/:slug",
    "/book-call",
    "/conference/join",
    "/connect-wallet",
    "/public/page/:id",
    "/content/published",
    "/content/published/:slug",
    "/store",
    "/store/cart",
    "/store/pay/:id",
    "/store/s/:slug",
    "/store/:id",
    "/management",
    "/demo/contacts",
    "/demo/tables",
    "/demo/vds",
    "/demo/ai",
    "/demo/security",
    "/demo/sidebar",
    "/demo/sidebar/text",
    "/demo/sidebar/languages",
    "/demo/sidebar/auth",
    "/demo/sidebar/buttons",
    "/demo/updates",
    "/management/dle",
    "/management/dle-blocks",
    "/management/create-proposal",
    "/management/proposals",
    "/management/modules",
    "/management/analytics",
    "/management/history",
    "/management/settings",
    "/management/add-module",
    "/management/remove-module",
    "/management/transfer-tokens",
    "/management/module-bridge-op",
    "/management/treasury-bridge-op",
    "/management/dle-core-op",
    "/settings/sidebar",
    "/settings/sidebar/text",
    "/settings/sidebar/languages",
    "/settings/sidebar/auth",
    "/settings/sidebar/buttons",
    "/settings/updates",
    "/content",
  ];
  for (const key of allowExactOrUnder) {
    if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = true;
  }
  return out;
}

function defaultFullAccessScreens() {
  const out = {};
  for (const key of SCREEN_KEYS) out[key] = true;
  return out;
}

/** Юзер = гость + CRM own + приват + свой контент / таблицы. */
function defaultUserScreens() {
  const out = defaultGuestScreens();
  const extra = [
    "/contacts-list",
    "/contacts/:id",
    "/contacts/:id/profile",
    "/contacts/:id/orders",
    "/contacts/:id/cart",
    "/contacts/:id/conference",
    "/contacts/:id/conference/live/:sessionId",
    "/personal-messages",
    "/personal-calls",
    "/admin-chat/:adminId",
    "/contacts-list/calls/calendar",
    "/contacts-list/broadcast",
    "/contacts-list/broadcast/agent",
    "/contacts-list/broadcast/analytics",
    "/contacts-list/broadcast/history",
    "/conference/live/:sessionId",
    "/tables",
    "/tables/create",
    "/tables/:id",
    "/tables/:id/edit",
    "/tables/:id/delete",
    "/content/create",
    "/content/store/product/new",
    "/content/store/product/:id",
    "/obyavleniya/drafts",
    "/obyavleniya/my-subscriptions",
  ];
  for (const key of extra) {
    if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = true;
  }
  return out;
}

function cloneDefaultScreens(role) {
  const key = roleKeyForScreens(role);
  if (key === "guest") return defaultGuestScreens();
  if (key === "user") return defaultUserScreens();
  return defaultFullAccessScreens();
}

function normalizeScreensMap(rowScreens, role) {
  const roleKey = roleKeyForScreens(role);
  const base = cloneDefaultScreens(roleKey);
  if (!rowScreens || typeof rowScreens !== "object") return base;
  const migrated = { ...rowScreens };
  const pathAliases = [
    ["/settings/ai/database", "/settings/security/database"],
    ["/settings/ai/email", "/settings/security/integrations/email"],
    ["/settings/ai/telegram", "/settings/security/integrations/telegram"],
    ["/settings/ai/vpn", "/settings/security/integrations/vpn"],
    ["/contacts-list/broadcast/agent", "/settings/ai/broadcast-agent"],
    ["/conferences/:sessionId/agent", "/settings/ai/conference-agent"],
    ["/contacts/:id/conference/agent", "/settings/ai/conference-agent"],
    ["/contacts-list/parser", "/settings/ai/site-parser"],
  ];
  for (const [from, to] of pathAliases) {
    if (
      Object.prototype.hasOwnProperty.call(migrated, from) &&
      !Object.prototype.hasOwnProperty.call(migrated, to)
    ) {
      migrated[to] = migrated[from];
    }
  }
  for (const key of SCREEN_KEYS) {
    if (migrated[key] === false) base[key] = false;
    else if (migrated[key] === true) base[key] = true;
  }
  if (roleKey === "guest") {
    for (const hub of GUEST_DEMO_HUB_SCREENS) base[hub] = true;
  }
  if (roleKey === "editor") {
    for (const locked of EDITOR_LOCKED_SCREENS) {
      if (Object.prototype.hasOwnProperty.call(base, locked))
        base[locked] = true;
    }
  }
  return base;
}

function isScreenAllowedByMap(screensMap, path) {
  const key = resolveScreenKey(path);
  if (!key) return true;
  if (!screensMap || typeof screensMap !== "object") return true;
  return screensMap[key] !== false;
}

function validateScreensMatrix(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "INVALID_SCREEN_CAPS" };
  }
  const data = {};
  for (const role of SCREEN_ROLES) {
    const block = body[role];
    if (!block || typeof block !== "object") {
      return { ok: false, error: "INVALID_SCREEN_CAPS" };
    }
    const normalized = {};
    for (const key of SCREEN_KEYS) {
      if (typeof block[key] !== "boolean") {
        return { ok: false, error: "INVALID_SCREEN_CAPS" };
      }
      normalized[key] = block[key];
    }
    if (role === "editor") {
      for (const locked of EDITOR_LOCKED_SCREENS) {
        normalized[locked] = true;
      }
    }
    data[role] = normalized;
  }
  return { ok: true, data };
}

function buildDefaultMatrix() {
  return {
    guest: cloneDefaultScreens("guest"),
    user: cloneDefaultScreens("user"),
    readonly: cloneDefaultScreens("readonly"),
    editor: cloneDefaultScreens("editor"),
  };
}

module.exports = {
  SCREEN_ROLES,
  SCREEN_GROUPS,
  SCREEN_KEYS,
  EDITOR_LOCKED_SCREENS,
  GUEST_DEMO_HUB_SCREENS,
  normalizePath,
  roleKeyForScreens,
  pathMatchesKey,
  resolveScreenKey,
  cloneDefaultScreens,
  normalizeScreensMap,
  isScreenAllowedByMap,
  validateScreensMatrix,
  buildDefaultMatrix,
};
