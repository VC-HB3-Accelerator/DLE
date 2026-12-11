/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Ссылки через @ в сообщении ведущему: статьи и объявления, таблицы, контакты, файлы медиатеки, прошлые чаты.
 * Поиск — теми же сервисами и правами, что инструменты ведущего. Ведущему уходит только
 * «что это и номер», содержимое он читает сам.
 */

const KINDS = ['page', 'table', 'contact', 'media', 'chat'];
const PER_KIND = 5;
const MAX_MENTIONS = 10;
const MAX_LABEL = 120;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const HOW = {
  page: (id) => `page.read page_id=${id}`,
  table: (id) => `tables.read table_id=${id}`,
  contact: (id) => `crm.contacts.get contact_id=${id}`,
  media: (id) => `media_id=${id}`,
  chat: (id) => `chats.read chat_id=${id}`,
};

const NAMES = {
  page: 'статья/объявление',
  table: 'таблица',
  contact: 'контакт',
  media: 'файл медиатеки',
  chat: 'прошлый чат',
};

function clipLabel(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
}

function contactLabel(contact) {
  const { shortWallet } = require('../utils/redactCrmData');
  const wallet = /^0x[a-fA-F0-9]{40}$/.test(String(contact.wallet || '')) ? shortWallet(contact.wallet) : '';
  return contact.name || wallet || `#${contact.id}`;
}

async function safe(load) {
  try {
    return await load();
  } catch {
    return [];
  }
}

function chatLabel(chat) {
  const date = chat.updatedAt ? new Date(chat.updatedAt).toISOString().slice(0, 10) : '';
  return clipLabel(chat.title) || (date ? `чат от ${date}` : 'чат без названия');
}

async function search({ ownerUserId, query = '', sessionId = null } = {}, hooks = {}) {
  const q = String(query || '').trim().slice(0, 60);
  const crm = hooks.crm || require('./orchCrmTools');
  const tables = hooks.tables || require('./orchTablesTools');
  const os = hooks.osTools || require('./orchOsTools');
  const sessions = hooks.sessions || require('./mediaAgentSessionService');
  const crmHooks = hooks.crmHooks || {};
  const excludeId = sessionId || null;
  const [pages, ownTables, contacts, media, chats] = await Promise.all([
    safe(async () => (await crm.listPages({ ownerUserId, query: q, limit: PER_KIND }, crmHooks)).pages.map((page) => ({
      kind: 'page',
      id: Number(page.id),
      label: clipLabel(page.title) || `#${page.id}`,
      sub: [page.category === 'listing' ? 'объявление' : 'статья', page.status].filter(Boolean).join(' · '),
    }))),
    safe(async () => (await tables.listTables({ ownerUserId, query: q }, hooks)).tables.slice(0, PER_KIND).map((table) => ({
      kind: 'table',
      id: Number(table.table_id),
      label: clipLabel(table.name) || `#${table.table_id}`,
      sub: `строк: ${table.row_count}`,
    }))),
    safe(async () => (await crm.searchContacts({ ownerUserId, query: q, limit: PER_KIND }, crmHooks)).contacts.map((contact) => ({
      kind: 'contact',
      id: Number(contact.id),
      label: clipLabel(contactLabel(contact)),
      sub: `#${contact.id}`,
    }))),
    safe(async () => (await os.listMedia({ ownerUserId, query: q, limit: PER_KIND }, hooks)).media.map((row) => ({
      kind: 'media',
      id: Number(row.id),
      label: clipLabel(row.title || row.file_name) || `#${row.id}`,
      sub: row.media_type || '',
    }))),
    safe(async () => (q
      ? await sessions.searchSessions({ ownerUserId, query: q, excludeId, limit: PER_KIND })
      : await sessions.recentSessions({ ownerUserId, excludeId, limit: PER_KIND })
    ).map((chat) => ({
      kind: 'chat',
      id: chat.id,
      label: chatLabel(chat),
      sub: chat.updatedAt ? new Date(chat.updatedAt).toISOString().slice(0, 10) : '',
    }))),
  ]);
  return {
    items: [...pages, ...ownTables, ...contacts, ...media, ...chats]
      .filter((item) => (item.kind === 'chat' ? UUID_RE.test(item.id) : item.id > 0)),
  };
}

/** Ссылки из запроса: только известные виды, целые id, без дублей. */
function normalize(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const kind = String(item?.kind || '');
    const id = kind === 'chat' ? String(item?.id || '').toLowerCase() : Number(item?.id);
    const valid = kind === 'chat' ? UUID_RE.test(id) : Number.isInteger(id) && id > 0;
    if (!KINDS.includes(kind) || !valid || seen.has(`${kind}:${id}`)) continue;
    seen.add(`${kind}:${id}`);
    out.push({ kind, id, label: clipLabel(item.label) });
    if (out.length >= MAX_MENTIONS) break;
  }
  return out;
}

/** Строка для модели. Подписи — текст пользователя, личные данные вычищаются. */
function note(mentions = []) {
  if (!mentions.length) return '';
  const { redactText } = require('../utils/redactCrmData');
  const lines = mentions.map((m) => {
    const label = m.kind === 'contact' ? '' : (m.label ? ` «${redactText(m.label)}»` : '');
    return `- ${NAMES[m.kind]} #${m.id}${label} → ${HOW[m.kind](m.id)}`;
  });
  return ['Пользователь сослался (содержимое читай инструментами):', ...lines].join('\n');
}

module.exports = {
  search,
  normalize,
  note,
  KINDS,
};
