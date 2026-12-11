/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * rag.answer: поиск по таблице-источнику базы знаний или по своей таблице. Чужая — как несуществующая.
 */

function fail(code, message, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

async function loadTableAccess(tableId) {
  const db = require('../db');
  const { rows } = await db.getQuery()(
    'SELECT created_by, is_rag_source_id FROM user_tables WHERE id = $1',
    [tableId]
  );
  return rows[0] || null;
}

async function answer({ query, tableId, ownerUserId } = {}, hooks = {}) {
  const q = String(query || '').trim();
  if (!q) throw fail('TOOL_SCHEMA', 'Нужен вопрос', 400);
  const id = Number(tableId);
  if (!Number.isInteger(id) || id <= 0) {
    throw fail('TABLE_REQUIRED', 'Укажите table_id базы знаний (найдите через tables.list)', 400);
  }
  const owner = Number(ownerUserId);
  const row = await (hooks.loadTableAccess || loadTableAccess)(id);
  const allowed = row && (Number(row.is_rag_source_id) === 1 || Number(row.created_by) === owner);
  if (!allowed) throw fail('TABLE_NOT_FOUND', 'Таблица не найдена', 404);
  const rag = hooks.rag || require('./ragService');
  const found = await rag.ragAnswer({
    tableId: id,
    userQuestion: q,
    userId: Number.isInteger(owner) && owner > 0 ? owner : null,
  });
  if (!found?.answer && !found?.context) {
    return { table_id: id, answer: null, note: 'В базе знаний нет подходящего ответа' };
  }
  return {
    table_id: id,
    answer: found.answer || null,
    context: found.context || null,
    score: found.score ?? null,
  };
}

module.exports = {
  answer,
};
