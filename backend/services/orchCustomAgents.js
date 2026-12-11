/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Помощники ведущего, созданные редактором (ТЗ §5.2): название, задача, промпт, инструменты чтения.
 * Кода не загружают; инструменты — только из белого списка; ведущий зовёт их через agents.delegate.
 */

const crypto = require('crypto');
const registry = require('./orchAgentRegistry');

const TABLE = 'ai_agents';
const MAX_AGENTS = 20;
const TITLE_MAX = 80;
const DESCRIPTION_MAX = 500;
const PROMPT_MAX = 8000;
const CACHE_MS = 30_000;

/** Только чтение, без поручений дальше: помощник не пишет и не плодит помощников. */
const ALLOWED_TOOLS = Object.freeze([
  'search_web',
  'fetch_url',
  'rag.answer',
  'tables.list',
  'tables.read',
  'file.parse',
  'media.list',
]);

let loadedAt = 0;
let loading = null;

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

function toAgent(row) {
  return {
    id: row.id,
    title: row.title,
    kind: 'worker',
    description: row.description || '',
    prompt: row.prompt || '',
    model_policy: 'chat',
    delegate: true,
    tools: (Array.isArray(row.tools) ? row.tools : []).filter((id) => ALLOWED_TOOLS.includes(id)),
    enabled: row.enabled !== false,
    created_by: row.created_by ?? null,
    custom: true,
    updated_at: row.updated_at || null,
  };
}

function text(value, max, field, { required = false } = {}) {
  const out = String(value ?? '').trim();
  if (required && !out) throw fail('VALIDATION', `Заполните поле «${field}»`);
  if (out.length > max) throw fail('VALIDATION', `Поле «${field}» длиннее ${max} знаков`);
  return out;
}

function cleanTools(tools) {
  const list = [...new Set((Array.isArray(tools) ? tools : []).map(String))];
  const bad = list.filter((id) => !ALLOWED_TOOLS.includes(id));
  if (bad.length) throw fail('TOOL_NOT_ALLOWED', `Нельзя дать помощнику: ${bad.join(', ')}`);
  if (!list.length) throw fail('VALIDATION', 'Выберите хотя бы один инструмент');
  return list;
}

function cleanInput(input = {}) {
  return {
    title: text(input.title, TITLE_MAX, 'Название', { required: true }),
    description: text(input.description, DESCRIPTION_MAX, 'Что умеет', { required: true }),
    prompt: text(input.prompt, PROMPT_MAX, 'Инструкция'),
    tools: cleanTools(input.tools),
    enabled: input.enabled !== false,
  };
}

async function refresh(hooks = {}) {
  const { rows } = await query(hooks)(
    `SELECT id, title, description, prompt, tools, enabled, created_by, updated_at
     FROM ${TABLE} ORDER BY created_at ASC`
  );
  const agents = rows.map(toAgent);
  registry.setCustomAgents(agents);
  loadedAt = Date.now();
  return agents;
}

/** Подтягивает помощников редактора в реестр; без таблицы — работаем на системных. */
async function ensureLoaded(hooks = {}) {
  if (!hooks.query && process.env.NODE_TEST_CONTEXT) return;
  if (Date.now() - loadedAt < CACHE_MS) return;
  loading = loading || refresh(hooks).catch(() => { loadedAt = Date.now(); }).finally(() => { loading = null; });
  await loading;
}

async function listAgents(hooks = {}) {
  return refresh(hooks);
}

async function createAgent(input, { userId } = {}, hooks = {}) {
  const data = cleanInput(input);
  const { rows: count } = await query(hooks)(`SELECT COUNT(*)::int AS n FROM ${TABLE}`);
  if (Number(count[0]?.n) >= MAX_AGENTS) throw fail('LIMIT', `Не больше ${MAX_AGENTS} помощников`);
  const id = `a_${crypto.randomBytes(4).toString('hex')}`;
  const { rows } = await query(hooks)(
    `INSERT INTO ${TABLE} (id, title, description, prompt, tools, enabled, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     RETURNING id, title, description, prompt, tools, enabled, created_by, updated_at`,
    [id, data.title, data.description, data.prompt, JSON.stringify(data.tools), data.enabled, Number(userId) || null]
  );
  await refresh(hooks);
  return toAgent(rows[0]);
}

async function updateAgent(id, input, hooks = {}) {
  const data = cleanInput(input);
  const { rows } = await query(hooks)(
    `UPDATE ${TABLE}
     SET title = $2, description = $3, prompt = $4, tools = $5::jsonb, enabled = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING id, title, description, prompt, tools, enabled, created_by, updated_at`,
    [String(id), data.title, data.description, data.prompt, JSON.stringify(data.tools), data.enabled]
  );
  if (!rows[0]) throw fail('NOT_FOUND', 'Помощник не найден', 404);
  await refresh(hooks);
  return toAgent(rows[0]);
}

async function removeAgent(id, hooks = {}) {
  const { rowCount } = await query(hooks)(`DELETE FROM ${TABLE} WHERE id = $1`, [String(id)]);
  if (!rowCount) throw fail('NOT_FOUND', 'Помощник не найден', 404);
  await refresh(hooks);
  return true;
}

function resetCache() {
  loadedAt = 0;
  registry.setCustomAgents([]);
}

module.exports = {
  ALLOWED_TOOLS,
  MAX_AGENTS,
  ensureLoaded,
  listAgents,
  createAgent,
  updateAgent,
  removeAgent,
  resetCache,
};
