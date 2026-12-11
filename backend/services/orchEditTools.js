/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Правка существующего ведущим: статьи и объявления, ячейки и строки таблиц, контакты.
 * Права — как у экранов ОС. Каждая правка сначала считается (preview: «было → станет»),
 * запись повторяет расчёт и возвращает снимок «до» (undo) для отмены хода.
 */

const MAX_PAGE_CHARS = 20000;
const MAX_EDITS = 20;
const MAX_CELLS = 200;
const MAX_ROWS = 200;
const PREVIEW_CHARS = 600;

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function encryptionKey(hooks) {
  return hooks.encryptionKey || require('../utils/encryptionUtils').getEncryptionKey();
}

async function viewer(ownerUserId, hooks) {
  const owner = Number(ownerUserId);
  if (!Number.isInteger(owner) || owner <= 0) throw fail('OWNER_REQUIRED', 'Нет владельца беседы', 403);
  const resolver = hooks.accessResolver || require('./accessResolverService');
  const access = await resolver.resolveAccess(owner);
  if (!access) throw fail('ACCESS_DENIED', 'Нет доступа', 403);
  return { owner, access, resolver };
}

function positiveId(raw, code, message) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw fail(code, message);
  return id;
}

function plain(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/div)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clip(text, max = PREVIEW_CHARS) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function occurrences(haystack, needle) {
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    count += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

/* ---------- Статьи и объявления (admin_pages_simple) ---------- */

async function loadPage(ctx, pageId, hooks) {
  const blog = hooks.blogAccess || require('./blogContentAccessService');
  const id = positiveId(pageId, 'PAGE_REQUIRED', 'Нужен page_id');
  const { rows } = await query(hooks)(
    `SELECT id, title, summary, content, status, category, visibility, show_in_blog, slug, format,
            owner_user_id, owner_domain, is_system_template, updated_at
     FROM admin_pages_simple WHERE id = $1 LIMIT 1`,
    [id]
  );
  const row = rows[0];
  if (!row || row.is_system_template || !blog.canWritePage(ctx.access, row, ctx.owner)) {
    throw fail('NOT_FOUND', 'Страница не найдена', 404);
  }
  return { row, blog };
}

async function readPage({ ownerUserId, pageId, offset = 0 } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  const { row } = await loadPage(ctx, pageId, hooks);
  const html = row.format === 'html' || !row.format ? String(row.content || '') : '';
  const start = Math.max(0, Number(offset) || 0);
  return {
    page_id: row.id,
    title: row.title || '',
    summary: row.summary || '',
    status: row.status,
    category: row.category || null,
    published: row.status === 'published',
    editable: row.format === 'html' || !row.format,
    total_chars: html.length,
    offset: start,
    content_html: html.slice(start, start + MAX_PAGE_CHARS),
    truncated: start + MAX_PAGE_CHARS < html.length,
  };
}

async function planPage({ ownerUserId, pageId, title, summary, edits, text } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  const { row, blog } = await loadPage(ctx, pageId, hooks);
  const next = { title: row.title || '', summary: row.summary || '', content: String(row.content || '') };
  const changes = [];
  const list = Array.isArray(edits) ? edits : [];
  const fullText = typeof text === 'string' && text.trim() ? text : '';
  if (list.length && fullText) throw fail('EDIT_ARGS', 'Либо edits (точечные замены), либо text (весь текст заново)');
  if ((list.length || fullText) && row.format && row.format !== 'html') {
    throw fail('PAGE_NOT_HTML', 'Это файл (PDF/картинка), текст не правится');
  }
  if (list.length > MAX_EDITS) throw fail('EDIT_ARGS', `Не больше ${MAX_EDITS} замен за вызов`);

  if (typeof title === 'string' && title.trim() && title.trim() !== next.title) {
    changes.push({ field: 'title', before: next.title, after: title.trim() });
    next.title = title.trim();
  }
  if (typeof summary === 'string' && summary.trim() !== next.summary) {
    changes.push({ field: 'summary', before: clip(next.summary), after: clip(summary.trim()) });
    next.summary = summary.trim();
  }
  for (const [i, edit] of list.entries()) {
    const find = String(edit?.find ?? '');
    const replace = String(edit?.replace ?? '');
    if (!find) throw fail('EDIT_ARGS', `Замена ${i + 1}: пустой find`);
    const count = occurrences(next.content, find);
    if (count === 0) throw fail('EDIT_FIND_NOT_FOUND', `Замена ${i + 1}: фрагмент не найден — перечитайте page.read и возьмите точный кусок HTML`);
    if (count > 1) throw fail('EDIT_FIND_AMBIGUOUS', `Замена ${i + 1}: фрагмент встречается ${count} раз — возьмите кусок длиннее`);
    next.content = next.content.replace(find, () => replace);
    changes.push({ field: 'content', before: clip(plain(find) || find), after: clip(plain(replace) || replace) });
  }
  if (fullText) {
    const cardDraft = hooks.cardDraft || require('./orchCardDraft');
    const content = require('./orchCrmTools').articleHtml(fullText, cardDraft.escapeHtml);
    if (content !== next.content) {
      changes.push({ field: 'content', before: clip(plain(next.content)), after: clip(plain(content)) });
      next.content = content;
    }
  }
  if (!changes.length) throw fail('NOTHING_TO_CHANGE', 'Изменений нет: всё уже так');

  const published = row.status === 'published';
  const statusAfter = published && !blog.canPublishDirectly(ctx.access) ? 'pending' : row.status;
  return {
    row,
    next,
    statusAfter,
    preview: {
      kind: 'page',
      target: `${row.category === 'listing' ? 'Объявление' : 'Статья'} «${row.title || row.id}»`,
      published,
      note: statusAfter !== row.status ? 'Страница уйдёт с сайта на проверку' : '',
      changes,
    },
  };
}

/** Текст и статус страницы в ленте поменялись — сбрасываем кэш ленты. */
async function refreshFeedAfterEdit() {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    await require('./feedCacheService').invalidateFeedCaches('orch_edit_page');
  } catch (e) {
    console.warn('[orchEditTools] сброс кэша ленты после правки:', e.message);
  }
}

async function updatePage(args = {}, hooks = {}) {
  const { row, next, statusAfter, preview } = await planPage(args, hooks);
  const { rows } = await query(hooks)(
    `UPDATE admin_pages_simple
     SET title = $2, summary = $3, content = $4, status = $5, updated_at = NOW()
     WHERE id = $1 AND updated_at IS NOT DISTINCT FROM $6
     RETURNING *`,
    [row.id, next.title, next.summary, next.content, statusAfter, row.updated_at]
  );
  if (!rows[0]) throw fail('PAGE_CHANGED', 'Страницу только что изменили — перечитайте page.read', 409);
  if (row.status === 'published') await refreshFeedAfterEdit();
  return {
    page_id: row.id,
    title: next.title,
    status: statusAfter,
    changed: [...new Set(preview.changes.map((c) => c.field))],
    editor_path: `/content/create?edit=${row.id}`,
    undo: {
      kind: 'page',
      id: row.id,
      label: preview.target,
      before: { title: row.title, summary: row.summary, content: row.content, status: row.status },
      after_updated_at: rows[0].updated_at,
    },
  };
}

/* ---------- Таблицы ---------- */

async function ownTable(tableId, ownerUserId, hooks) {
  const owner = positiveId(ownerUserId, 'OWNER_REQUIRED', 'Нет владельца беседы');
  const id = positiveId(tableId, 'TABLE_REQUIRED', 'Нужен table_id');
  const { rows } = await query(hooks)('SELECT created_by FROM user_tables WHERE id = $1', [id]);
  if (!rows[0] || Number(rows[0].created_by) !== owner) throw fail('TABLE_NOT_FOUND', 'Таблица не найдена', 404);
  return id;
}

async function tableColumns(tableId, hooks) {
  const { rows } = await query(hooks)(
    `SELECT id, decrypt_text(name_encrypted, $2) AS name FROM user_columns WHERE table_id = $1 ORDER BY "order", id`,
    [tableId, encryptionKey(hooks)]
  );
  return rows.map((row) => ({ id: Number(row.id), name: String(row.name || '') }));
}

async function tableRows(tableId, rowIds, hooks) {
  const { rows } = await query(hooks)(
    'SELECT id FROM user_rows WHERE table_id = $1 AND id = ANY($2::int[])',
    [tableId, rowIds]
  );
  return new Set(rows.map((row) => Number(row.id)));
}

async function cellValues(rowIds, hooks) {
  if (!rowIds.length) return [];
  const { rows } = await query(hooks)(
    `SELECT row_id, column_id, decrypt_text(value_encrypted, $2) AS value
     FROM user_cell_values WHERE row_id = ANY($1::int[])`,
    [rowIds, encryptionKey(hooks)]
  );
  return rows.map((row) => ({ row_id: Number(row.row_id), column_id: Number(row.column_id), value: row.value ?? '' }));
}

function findColumn(columns, raw) {
  const asId = Number(raw);
  if (Number.isInteger(asId) && asId > 0) {
    const byId = columns.find((col) => col.id === asId);
    if (byId) return byId;
  }
  const name = String(raw ?? '').trim().toLowerCase();
  return columns.find((col) => col.name.trim().toLowerCase() === name) || null;
}

async function planCells({ ownerUserId, tableId, cells } = {}, hooks = {}) {
  const id = await ownTable(tableId, ownerUserId, hooks);
  const list = Array.isArray(cells) ? cells : [];
  if (!list.length) throw fail('CELLS_REQUIRED', 'Нужны cells: row_id, column, value');
  if (list.length > MAX_CELLS) throw fail('EDIT_ARGS', `Не больше ${MAX_CELLS} ячеек за вызов`);
  const columns = await tableColumns(id, hooks);
  const rowIds = [...new Set(list.map((cell) => Number(cell?.row_id)).filter((n) => Number.isInteger(n) && n > 0))];
  const known = await tableRows(id, rowIds, hooks);
  const current = new Map((await cellValues([...known], hooks)).map((c) => [`${c.row_id}:${c.column_id}`, c.value]));
  const writes = new Map();
  for (const [i, cell] of list.entries()) {
    const rowId = Number(cell?.row_id);
    if (!known.has(rowId)) throw fail('ROW_NOT_FOUND', `Ячейка ${i + 1}: строки ${cell?.row_id} нет в этой таблице`, 404);
    const column = findColumn(columns, cell?.column ?? cell?.column_id);
    if (!column) throw fail('COLUMN_NOT_FOUND', `Ячейка ${i + 1}: нет колонки «${cell?.column ?? cell?.column_id}»`, 404);
    const value = cell?.value == null ? '' : String(cell.value);
    writes.set(`${rowId}:${column.id}`, { row_id: rowId, column_id: column.id, column: column.name, value });
  }
  const changes = [];
  const before = [];
  for (const [key, write] of writes) {
    const was = current.has(key) ? current.get(key) : null;
    if ((was ?? '') === write.value) continue;
    before.push({ row_id: write.row_id, column_id: write.column_id, value: was, after: write.value });
    changes.push({ field: `строка ${write.row_id} · ${write.column}`, before: clip(was ?? ''), after: clip(write.value) });
  }
  if (!changes.length) throw fail('NOTHING_TO_CHANGE', 'Изменений нет: значения уже такие');
  const writeList = [...writes.values()].filter((w) => before.some((b) => b.row_id === w.row_id && b.column_id === w.column_id));
  return {
    tableId: id,
    writes: writeList,
    before,
    preview: { kind: 'cells', target: `Таблица #${id}`, published: false, note: '', changes },
  };
}

async function afterTableChange(tableId, { changedRows = [], deletedRows = [] } = {}, hooks = {}) {
  if (hooks.tableSync) return hooks.tableSync(tableId, { changedRows, deletedRows });
  if (process.env.NODE_TEST_CONTEXT) return null;
  const mirror = require('./aiAssistantRulesMirrorService');
  for (const rowId of changedRows) {
    await mirror.syncTableRowToRule(tableId, rowId).catch((e) => console.warn('[orchEditTools] правила:', e.message));
  }
  try {
    if (await mirror.isRagSourceTable(tableId)) await require('./ragPgvectorService').rebuildFaqTable(tableId);
  } catch (e) {
    console.warn('[orchEditTools] индекс FAQ:', e.message);
  }
  require('../wsHub').broadcastTableUpdate(tableId);
  return null;
}

async function writeCell(rowId, columnId, value, hooks) {
  if (value === '' || value == null) {
    await query(hooks)('DELETE FROM user_cell_values WHERE row_id = $1 AND column_id = $2', [rowId, columnId]);
    return;
  }
  await query(hooks)(
    `INSERT INTO user_cell_values (row_id, column_id, value_encrypted)
     VALUES ($1, $2, encrypt_text($3, $4))
     ON CONFLICT (row_id, column_id) DO UPDATE
       SET value_encrypted = encrypt_text($3, $4), updated_at = NOW()`,
    [rowId, columnId, String(value), encryptionKey(hooks)]
  );
}

async function updateCells(args = {}, hooks = {}) {
  const { tableId, writes, before, preview } = await planCells(args, hooks);
  for (const write of writes) await writeCell(write.row_id, write.column_id, write.value, hooks);
  await afterTableChange(tableId, { changedRows: [...new Set(writes.map((w) => w.row_id))] }, hooks);
  return {
    table_id: tableId,
    updated: writes.length,
    undo: { kind: 'cells', table_id: tableId, label: preview.target, before },
  };
}

async function planDeleteRows({ ownerUserId, tableId, rowIds } = {}, hooks = {}) {
  const id = await ownTable(tableId, ownerUserId, hooks);
  const wanted = [...new Set((Array.isArray(rowIds) ? rowIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!wanted.length) throw fail('ROWS_REQUIRED', 'Нужны row_ids');
  if (wanted.length > MAX_ROWS) throw fail('EDIT_ARGS', `Не больше ${MAX_ROWS} строк за вызов`);
  const known = await tableRows(id, wanted, hooks);
  const missing = wanted.filter((rowId) => !known.has(rowId));
  if (missing.length) throw fail('ROW_NOT_FOUND', `Строк ${missing.join(', ')} нет в этой таблице`, 404);
  const columns = await tableColumns(id, hooks);
  const cells = await cellValues(wanted, hooks);
  const rows = wanted.map((rowId) => ({
    row_id: rowId,
    cells: cells.filter((c) => c.row_id === rowId).map(({ column_id, value }) => ({ column_id, value })),
  }));
  const label = (row) => row.cells
    .map((c) => `${columns.find((col) => col.id === c.column_id)?.name || c.column_id}: ${c.value}`)
    .join('; ');
  return {
    tableId: id,
    rows,
    preview: {
      kind: 'rows',
      target: `Таблица #${id}`,
      published: false,
      note: `Удалить строк: ${rows.length}`,
      changes: rows.slice(0, 20).map((row) => ({ field: `строка ${row.row_id}`, before: clip(label(row), 200), after: '' })),
    },
  };
}

async function deleteRows(args = {}, hooks = {}) {
  const { tableId, rows, preview } = await planDeleteRows(args, hooks);
  const ids = rows.map((row) => row.row_id);
  if (!hooks.tableSync && !process.env.NODE_TEST_CONTEXT) {
    const mirror = require('./aiAssistantRulesMirrorService');
    for (const rowId of ids) {
      await mirror.deleteRuleIfMirrorRow(tableId, rowId).catch((e) => console.warn('[orchEditTools] правила:', e.message));
    }
  }
  await query(hooks)('DELETE FROM user_rows WHERE table_id = $1 AND id = ANY($2::int[])', [tableId, ids]);
  if (!hooks.tableSync && !process.env.NODE_TEST_CONTEXT) {
    const tags = require('./contactViewerTagsService');
    for (const rowId of ids) {
      await tags.cascadeDeleteTagRow(tableId, rowId).catch((e) => console.warn('[orchEditTools] теги:', e.message));
    }
  }
  await afterTableChange(tableId, { deletedRows: ids }, hooks);
  return {
    table_id: tableId,
    deleted: ids.length,
    undo: { kind: 'rows', table_id: tableId, label: preview.target, rows },
  };
}

/* ---------- Контакты ---------- */

async function planContact({ ownerUserId, contactId, name, comment } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  if (!ctx.resolver.isPlatformEditor(ctx.access)) throw fail('ACCESS_DENIED', 'Правка контактов ведущим — только редактору', 403);
  const id = positiveId(contactId, 'CONTACT_REQUIRED', 'Нужен contact_id');
  if (!(await ctx.resolver.canEditContact(ctx.access, id, ctx.owner))) throw fail('NOT_FOUND', 'Контакт не найден', 404);
  const key = encryptionKey(hooks);
  const { rows } = await query(hooks)(
    `SELECT id,
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN '' ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN '' ELSE decrypt_text(last_name_encrypted, $2) END AS last_name,
       CASE WHEN comment_encrypted IS NULL OR comment_encrypted = '' THEN NULL ELSE decrypt_text(comment_encrypted, $2) END AS comment
     FROM users WHERE id = $1`,
    [id, key]
  );
  const row = rows[0];
  if (!row) throw fail('NOT_FOUND', 'Контакт не найден', 404);
  const before = { first_name: row.first_name || '', last_name: row.last_name || '', comment: row.comment ?? null };
  const next = { ...before };
  const changes = [];
  if (typeof name === 'string') {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    const wasName = [before.first_name, before.last_name].filter(Boolean).join(' ');
    if (name.trim() !== wasName) {
      next.first_name = parts[0] || '';
      next.last_name = parts.slice(1).join(' ');
      changes.push({ field: 'имя', before: wasName, after: name.trim() });
    }
  }
  if (typeof comment === 'string' && (comment.trim() || null) !== before.comment) {
    next.comment = comment.trim() || null;
    changes.push({ field: 'комментарий', before: clip(before.comment ?? ''), after: clip(next.comment ?? '') });
  }
  if (!changes.length) throw fail('NOTHING_TO_CHANGE', 'Изменений нет: всё уже так');
  return {
    id,
    before,
    next,
    preview: { kind: 'contact', target: `Контакт #${id}`, published: false, note: '', changes },
  };
}

async function writeContact(id, data, hooks) {
  const key = encryptionKey(hooks);
  await query(hooks)(
    `UPDATE users SET first_name_encrypted = encrypt_text($2, $4), last_name_encrypted = encrypt_text($3, $4)
     WHERE id = $1`,
    [id, data.first_name || '', data.last_name || '', key]
  );
  const files = hooks.userContactFiles || require('./userContactFilesService');
  await files.updateContactExtras(id, { comment: data.comment }, key);
  if (hooks.notifyContacts) hooks.notifyContacts(id);
  else if (!process.env.NODE_TEST_CONTEXT) require('../wsHub').broadcastContactsUpdate();
}

async function updateContact(args = {}, hooks = {}) {
  const { id, before, next, preview } = await planContact(args, hooks);
  await writeContact(id, next, hooks);
  return {
    contact_id: id,
    changed: preview.changes.map((c) => c.field),
    undo: { kind: 'contact', id, label: preview.target, before, after: next },
  };
}

/* ---------- Предпросмотр для «да» ---------- */

const PLANNERS = {
  'page.update': (args, ownerUserId, hooks) => planPage({
    ownerUserId, pageId: args.page_id, title: args.title, summary: args.summary, edits: args.edits, text: args.text,
  }, hooks),
  'tables.update_cells': (args, ownerUserId, hooks) => planCells({
    ownerUserId, tableId: args.table_id, cells: args.cells,
  }, hooks),
  'tables.delete_rows': (args, ownerUserId, hooks) => planDeleteRows({
    ownerUserId, tableId: args.table_id, rowIds: args.row_ids,
  }, hooks),
  'crm.contacts.update': (args, ownerUserId, hooks) => planContact({
    ownerUserId, contactId: args.contact_id, name: args.name, comment: args.comment,
  }, hooks),
};

/** «Было → станет» для окна подтверждения; null — у инструмента нет предпросмотра. */
async function preview(toolId, args = {}, ownerUserId, hooks = {}) {
  const planner = PLANNERS[toolId];
  if (!planner) return null;
  return (await planner(args || {}, ownerUserId, hooks)).preview;
}

module.exports = {
  viewer,
  loadPage,
  ownTable,
  tableColumns,
  cellValues,
  writeCell,
  afterTableChange,
  refreshFeedAfterEdit,
  writeContact,
  readPage,
  updatePage,
  updateCells,
  deleteRows,
  updateContact,
  preview,
  PREVIEW_TOOLS: new Set(Object.keys(PLANNERS)),
};
