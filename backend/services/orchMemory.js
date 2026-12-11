/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Память ведущего: заметки редактора, которые попадают в каждый новый чат.
 * Добавляет сам редактор или ведущий (memory.save) — только после «да».
 */

const crypto = require('crypto');
const ownerGuard = require('./orchOwnerGuard');

const TABLE = 'ai_agent_memory';
const MAX_NOTES = 50;
const TEXT_MAX = 500;
const SOURCES = new Set(['manual', 'agent']);

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = true;
  return error;
}

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function ownerOf(ownerUserId) {
  const owner = ownerGuard.sessionIdOf(ownerUserId);
  if (!owner) throw fail('OWNER_REQUIRED', 'Нет владельца', 403);
  return owner;
}

function toNote(row) {
  return {
    id: row.id,
    text: row.text,
    source: row.source,
    created_at: row.created_at,
  };
}

async function listNotes({ ownerUserId } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const { rows } = await query(hooks)(
    `SELECT id, text, source, created_at FROM ${TABLE}
     WHERE owner_user_id = $1 ORDER BY created_at ASC LIMIT $2`,
    [owner, MAX_NOTES]
  );
  return rows.map(toNote);
}

/** Для системного сообщения: без базы (тесты, сбой) — ведущий работает без памяти. */
async function notesForPrompt(ownerUserId, hooks = {}) {
  if (hooks.memoryNotes) return hooks.memoryNotes;
  if (process.env.NODE_TEST_CONTEXT && !hooks.query) return [];
  try {
    return await listNotes({ ownerUserId }, hooks);
  } catch {
    return [];
  }
}

async function addNote({ ownerUserId, text, source = 'manual' } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) throw fail('VALIDATION', 'Пустая заметка');
  if (clean.length > TEXT_MAX) throw fail('VALIDATION', `Заметка длиннее ${TEXT_MAX} знаков`);
  const { rows: count } = await query(hooks)(
    `SELECT COUNT(*)::int AS n FROM ${TABLE} WHERE owner_user_id = $1`,
    [owner]
  );
  if (Number(count[0]?.n) >= MAX_NOTES) throw fail('LIMIT', `Не больше ${MAX_NOTES} заметок — удалите лишние`);
  const { rows } = await query(hooks)(
    `INSERT INTO ${TABLE} (id, owner_user_id, text, source)
     VALUES ($1, $2, $3, $4)
     RETURNING id, text, source, created_at`,
    [`m_${crypto.randomBytes(5).toString('hex')}`, owner, clean, SOURCES.has(source) ? source : 'manual']
  );
  return toNote(rows[0]);
}

async function removeNote({ ownerUserId, id } = {}, hooks = {}) {
  const owner = ownerOf(ownerUserId);
  const { rowCount } = await query(hooks)(
    `DELETE FROM ${TABLE} WHERE id = $1 AND owner_user_id = $2`,
    [String(id || ''), owner]
  );
  if (!rowCount) throw fail('NOT_FOUND', 'Заметка не найдена', 404);
  return true;
}

module.exports = {
  MAX_NOTES,
  TEXT_MAX,
  listNotes,
  notesForPrompt,
  addNote,
  removeNote,
};
