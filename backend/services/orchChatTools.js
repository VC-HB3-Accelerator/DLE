/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Прошлые чаты владельца для ведущего: поиск по словам и чтение переписки.
 * Только свои чаты; почта, телефоны и кошельки в тексте скрываются, как в CRM.
 */

const { redactText } = require('../utils/redactCrmData');

function dateOf(ms) {
  return ms ? new Date(ms).toISOString().slice(0, 10) : null;
}

function sessionsOf(hooks) {
  return hooks.sessions || require('./mediaAgentSessionService');
}

async function search({ ownerUserId, query, excludeId = null } = {}, hooks = {}) {
  const rows = await sessionsOf(hooks).searchSessions({ ownerUserId, query, excludeId, limit: 10 });
  return {
    query: String(query || '').trim().slice(0, 200),
    chats: rows.map((row) => ({
      chat_id: row.id,
      title: redactText(row.title || ''),
      date: dateOf(row.updatedAt),
      archived: row.archived,
      messages: row.messages,
      snippets: row.snippets.map((s) => ({ index: s.index, role: s.role, text: redactText(s.text) })),
    })),
  };
}

async function read({ ownerUserId, chatId, offset = 0 } = {}, hooks = {}) {
  const chat = await sessionsOf(hooks).readSessionText({ ownerUserId, id: chatId, offset });
  const next = chat.offset + chat.messages.length;
  return {
    chat_id: chat.id,
    title: redactText(chat.title || ''),
    date: dateOf(chat.updatedAt),
    total: chat.total,
    offset: chat.offset,
    messages: chat.messages.map((m) => ({ index: m.index, role: m.role, text: redactText(m.text) })),
    ...(next < chat.total ? { next_offset: next } : {}),
  };
}

module.exports = {
  search,
  read,
};
