/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Самопроверка ведущего: после записи сервер перечитывает объект из базы и сверяет
 * с тем, что должно было получиться. Что ожидать — из журнала отмены (снимок «после»,
 * созданные id) и аргументов вызова. Проверяет «записалось ли», не смысл.
 */

const CLIP = 60;

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function encryptionKey(hooks) {
  return hooks.encryptionKey || require('../utils/encryptionUtils').getEncryptionKey();
}

function clip(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > CLIP ? `${text.slice(0, CLIP)}…` : text;
}

async function existing(sql, ids, hooks) {
  const { rows } = await query(hooks)(sql, ids);
  return new Set(rows.map((row) => Number(row.id)));
}

async function checkPage(entry, args, result, hooks) {
  const { rows } = await query(hooks)(
    'SELECT title, summary, content, status FROM admin_pages_simple WHERE id = $1 LIMIT 1',
    [entry.id]
  );
  const page = rows[0];
  if (!page) return ['страницы нет в базе'];
  const problems = [];
  if (typeof args.title === 'string' && args.title.trim() && page.title !== args.title.trim()) {
    problems.push(`заголовок «${clip(page.title)}», а должен «${clip(args.title)}»`);
  }
  if (typeof args.summary === 'string' && args.summary.trim() && page.summary !== args.summary.trim()) {
    problems.push('описание не то, что записывали');
  }
  for (const item of Array.isArray(args.edits) ? args.edits : []) {
    const replace = String(item?.replace ?? '');
    if (replace && !String(page.content || '').includes(replace)) problems.push(`в тексте нет «${clip(replace)}»`);
  }
  if (typeof args.text === 'string' && args.text.trim() && !String(page.content || '').trim()) {
    problems.push('текст страницы пустой');
  }
  if (result.status && page.status !== result.status) problems.push(`статус «${page.status}», ожидался «${result.status}»`);
  return problems;
}

async function checkCells(entry, hooks) {
  const list = entry.before || [];
  const rowIds = [...new Set(list.map((cell) => Number(cell.row_id)))];
  const { rows } = await query(hooks)(
    `SELECT row_id, column_id, decrypt_text(value_encrypted, $2) AS value
     FROM user_cell_values WHERE row_id = ANY($1::int[])`,
    [rowIds, encryptionKey(hooks)]
  );
  const now = new Map(rows.map((row) => [`${row.row_id}:${row.column_id}`, row.value]));
  return list
    .filter((cell) => String(now.get(`${cell.row_id}:${cell.column_id}`) ?? '') !== String(cell.after ?? ''))
    .map((cell) => `строка ${cell.row_id}, колонка ${cell.column_id}: «${clip(now.get(`${cell.row_id}:${cell.column_id}`))}» вместо «${clip(cell.after)}»`);
}

async function checkDeletedRows(entry, hooks) {
  const ids = (entry.rows || []).map((row) => Number(row.row_id));
  const left = await existing('SELECT id FROM user_rows WHERE id = ANY($1::int[])', [ids], hooks);
  return left.size ? [`строки остались: ${[...left].join(', ')}`] : [];
}

async function checkContact(entry, hooks) {
  const { rows } = await query(hooks)(
    `SELECT
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN '' ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN '' ELSE decrypt_text(last_name_encrypted, $2) END AS last_name,
       CASE WHEN comment_encrypted IS NULL OR comment_encrypted = '' THEN NULL ELSE decrypt_text(comment_encrypted, $2) END AS comment
     FROM users WHERE id = $1`,
    [entry.id, encryptionKey(hooks)]
  );
  const now = rows[0];
  if (!now) return ['контакта нет в базе'];
  const after = entry.after || {};
  const problems = [];
  if (`${now.first_name} ${now.last_name}`.trim() !== `${after.first_name || ''} ${after.last_name || ''}`.trim()) {
    problems.push('имя не то, что записывали');
  }
  if (String(now.comment ?? '') !== String(after.comment ?? '')) problems.push('комментарий не тот, что записывали');
  return problems;
}

async function checkCreated(entry, hooks) {
  if (entry.kind === 'created_page') {
    const found = await existing('SELECT id FROM admin_pages_simple WHERE id = $1', [entry.id], hooks);
    return found.size ? [] : [`черновика #${entry.id} нет в базе`];
  }
  if (entry.kind === 'created_table') {
    const found = await existing('SELECT id FROM user_tables WHERE id = $1', [entry.id], hooks);
    return found.size ? [] : [`таблицы #${entry.id} нет в базе`];
  }
  const table = entry.kind === 'created_columns' ? 'user_columns' : 'user_rows';
  const found = await existing(
    `SELECT id FROM ${table} WHERE table_id = $1 AND id = ANY($2::int[])`,
    [entry.table_id, entry.ids],
    hooks
  );
  const missing = entry.ids.filter((id) => !found.has(Number(id)));
  if (!missing.length) return [];
  return [`${entry.kind === 'created_columns' ? 'колонок' : 'строк'} нет в базе: ${missing.join(', ')}`];
}

const CREATED_KINDS = new Set(['created_page', 'created_table', 'created_columns', 'created_rows']);

/** Что проверять: журнал отмены записи. Контакт из crm.contacts.create журнала «удалить» не имеет — по результату. */
function targetOf(toolId, entry, result) {
  if (toolId === 'crm.contacts.create' && result?.contact?.id && !result.attached) {
    return { kind: 'created_contact', id: Number(result.contact.id) };
  }
  if (!entry) return null;
  if (['page', 'cells', 'rows', 'contact'].includes(entry.kind) || CREATED_KINDS.has(entry.kind)) return entry;
  return null;
}

/**
 * @returns {Promise<null | { status: 'ok' | 'failed' | 'unchecked', problems: string[] }>}
 * null — для этого инструмента проверки нет.
 */
async function check({ toolId, args = {}, entry = null, result = {} } = {}, hooks = {}) {
  if (!result || result.error) return null;
  const target = targetOf(toolId, entry, result);
  if (!target) return null;
  if (!hooks.query && process.env.NODE_TEST_CONTEXT) return null;
  try {
    let problems;
    if (target.kind === 'page') problems = await checkPage(target, args, result, hooks);
    else if (target.kind === 'cells') problems = await checkCells(target, hooks);
    else if (target.kind === 'rows') problems = await checkDeletedRows(target, hooks);
    else if (target.kind === 'contact') problems = await checkContact(target, hooks);
    else if (target.kind === 'created_contact') {
      const found = await existing('SELECT id FROM users WHERE id = $1', [target.id], hooks);
      problems = found.size ? [] : [`контакта #${target.id} нет в базе`];
    } else problems = await checkCreated(target, hooks);
    return { status: problems.length ? 'failed' : 'ok', problems: problems.slice(0, 5) };
  } catch (e) {
    return { status: 'unchecked', problems: [`не удалось перечитать: ${clip(e.message)}`] };
  }
}

/** Ключ объекта — для правила «исправить один раз». */
function keyOf(toolId, entry, result) {
  const target = targetOf(toolId, entry, result);
  if (!target) return toolId;
  return `${toolId}:${target.id || target.table_id || ''}`;
}

module.exports = {
  check,
  keyOf,
};
