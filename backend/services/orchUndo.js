/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Отмена хода ведущего. Журнал хода (job.lead.undo) — правки со снимком «до» и созданное.
 * Правка возвращается, только если после хода её никто не менял. Созданные черновики,
 * таблицы, строки, колонки, рассылки (не запущенные), заметки и связи тегов удаляются;
 * контакты, товары и медиа остаются (называются в отчёте); выкладка и запуски — необратимы.
 */

const edit = require('./orchEditTools');

const KEEP = 'keep';
const IRREVERSIBLE = 'irreversible';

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

const idsOf = (list) => (Array.isArray(list) ? list : []).map((item) => Number(item?.id)).filter((n) => n > 0);

/** Запись журнала для созданного и необратимого; правки приносят свой undo сами. */
const CREATED = {
  'blog.create_draft': (a, r) => r.page_id && { kind: 'created_page', id: r.page_id, label: `Черновик статьи «${a.title || r.page_id}»` },
  'listing.create_draft': (a, r) => r.page_id && { kind: 'created_page', id: r.page_id, label: `Черновик объявления «${a.brief?.title || r.page_id}»` },
  'tables.create': (a, r) => r.table_id && { kind: 'created_table', id: r.table_id, label: `Таблица «${a.name || r.table_id}»` },
  'tables.add_columns': (a, r) => idsOf(r.columns).length && {
    kind: 'created_columns', table_id: r.table_id, ids: idsOf(r.columns), label: `Колонки в таблице #${r.table_id} (${idsOf(r.columns).length})`,
  },
  'tables.add_rows': (a, r) => idsOf(r.rows).length && {
    kind: 'created_rows', table_id: r.table_id, ids: idsOf(r.rows), label: `Строки в таблице #${r.table_id} (${idsOf(r.rows).length})`,
  },
  'broadcast.create_draft': (a, r) => r.campaign_id && { kind: 'created_broadcast', id: r.campaign_id, label: `Черновик рассылки «${a.subject || r.campaign_id}»` },
  'memory.save': (a, r) => r.note_id && { kind: 'created_note', id: r.note_id, label: 'Заметка в памяти' },
  'schedule.create': (a, r) => r.schedule_id && { kind: 'created_schedule', id: r.schedule_id, label: `Задача по расписанию «${r.title || a.title || r.schedule_id}»` },
  'crm.contacts.create': (a, r) => r.contact?.id && !r.attached && { kind: KEEP, label: `Контакт #${r.contact.id} остаётся` },
  'store.create_draft': (a, r) => r.product_id && { kind: KEEP, label: `Черновик товара #${r.product_id} остаётся` },
  'media.generate': (a, r) => r.media_id && { kind: KEEP, label: `${r.kind === 'video' ? 'Видео' : 'Картинка'} #${r.media_id} остаётся в медиатеке` },
  'card.generate_slot': () => ({ kind: KEEP, label: 'Сгенерированные кадры остаются в медиатеке' }),
  'listing.attach_media': (a) => ({ kind: KEEP, label: `Фото в объявлении #${a.page_id || ''} остаются` }),
  'store.attach_media': (a) => ({ kind: KEEP, label: `Фото в товаре #${a.product_id || ''} остаются` }),
  'card.publish': () => ({ kind: IRREVERSIBLE, label: 'Карточка выложена на сайт — снять можно только в редакторе' }),
  'listing.batch_start': () => ({ kind: IRREVERSIBLE, label: 'Пакет фото запущен и оплачен' }),
  'site_parser.start_job': () => ({ kind: IRREVERSIBLE, label: 'Парсер сайтов записывает сведения в комментарии контактов' }),
  'propose.start': () => ({ kind: KEEP, label: 'Propose-run уже идёт; CRM не меняли — Accept в отчёте' }),
};

function entryFor(toolId, args = {}, result = {}) {
  if (!result || result.error) return null;
  const make = CREATED[toolId];
  return make ? make(args || {}, result) || null : null;
}

function actionOf(entry) {
  if (entry.kind === KEEP) return KEEP;
  if (entry.kind === IRREVERSIBLE) return IRREVERSIBLE;
  return String(entry.kind).startsWith('created_') ? 'delete' : 'revert';
}

/** Что сделает отмена — без обращения к базе. */
function plan(entries = []) {
  return [...entries].reverse().map((entry) => ({ action: actionOf(entry), label: entry.label || entry.kind }));
}

const done = (entry, extra = '') => ({ label: entry.label, status: 'done', ...(extra ? { reason: extra } : {}) });
const skipped = (entry, reason) => ({ label: entry.label, status: 'skipped', reason });

async function revertPage(entry, ctx, hooks) {
  let page;
  try {
    ({ row: page } = await edit.loadPage(ctx, entry.id, hooks));
  } catch {
    return skipped(entry, 'страницы больше нет или нет доступа');
  }
  if (String(page.updated_at) !== String(entry.after_updated_at)) return skipped(entry, 'страницу изменили после хода — не трогаю');
  const blog = hooks.blogAccess || require('./blogContentAccessService');
  const before = entry.before || {};
  const status = before.status === 'published' && !blog.canPublishDirectly(ctx.access) ? page.status : before.status;
  const { rows } = await query(hooks)(
    `UPDATE admin_pages_simple SET title = $2, summary = $3, content = $4, status = $5, updated_at = NOW()
     WHERE id = $1 AND updated_at IS NOT DISTINCT FROM $6 RETURNING *`,
    [page.id, before.title, before.summary, before.content, status, page.updated_at]
  );
  if (!rows[0]) return skipped(entry, 'страницу изменили после хода — не трогаю');
  if (page.status === 'published' || status === 'published') await edit.refreshFeedAfterEdit();
  return done(entry, status !== before.status ? 'текст возвращён, статус — после проверки редактора' : '');
}

async function revertCells(entry, ctx, hooks) {
  let tableId;
  try {
    tableId = await edit.ownTable(entry.table_id, ctx.owner, hooks);
  } catch {
    return skipped(entry, 'таблицы больше нет');
  }
  const list = entry.before || [];
  const rows = [...new Set(list.map((cell) => cell.row_id))];
  const now = new Map((await edit.cellValues(rows, hooks)).map((c) => [`${c.row_id}:${c.column_id}`, c.value]));
  let restored = 0;
  let conflicts = 0;
  for (const cell of list) {
    const current = now.has(`${cell.row_id}:${cell.column_id}`) ? now.get(`${cell.row_id}:${cell.column_id}`) : '';
    if (cell.after !== undefined && String(current ?? '') !== String(cell.after ?? '')) {
      conflicts += 1;
      continue;
    }
    await edit.writeCell(cell.row_id, cell.column_id, cell.value ?? '', hooks);
    restored += 1;
  }
  if (restored) await edit.afterTableChange(tableId, { changedRows: rows }, hooks);
  if (!restored) return skipped(entry, 'ячейки изменили после хода — не трогаю');
  return done(entry, conflicts ? `не тронуто ячеек, изменённых после хода: ${conflicts}` : '');
}

async function restoreRows(entry, ctx, hooks) {
  let tableId;
  try {
    tableId = await edit.ownTable(entry.table_id, ctx.owner, hooks);
  } catch {
    return skipped(entry, 'таблицы больше нет');
  }
  const columns = new Set((await edit.tableColumns(tableId, hooks)).map((col) => col.id));
  const created = [];
  for (const row of entry.rows || []) {
    const { rows } = await query(hooks)('INSERT INTO user_rows (table_id) VALUES ($1) RETURNING id', [tableId]);
    const rowId = Number(rows[0].id);
    created.push(rowId);
    for (const cell of row.cells || []) {
      if (columns.has(Number(cell.column_id))) await edit.writeCell(rowId, cell.column_id, cell.value, hooks);
    }
  }
  await edit.afterTableChange(tableId, { changedRows: created }, hooks);
  return done(entry, `строки возвращены (новые номера: ${created.join(', ')})`);
}

async function revertContact(entry, ctx, hooks) {
  if (!ctx.resolver.isPlatformEditor(ctx.access) || !(await ctx.resolver.canEditContact(ctx.access, entry.id, ctx.owner))) {
    return skipped(entry, 'нет доступа к контакту');
  }
  const { rows } = await query(hooks)(
    `SELECT
       CASE WHEN first_name_encrypted IS NULL OR first_name_encrypted = '' THEN '' ELSE decrypt_text(first_name_encrypted, $2) END AS first_name,
       CASE WHEN last_name_encrypted IS NULL OR last_name_encrypted = '' THEN '' ELSE decrypt_text(last_name_encrypted, $2) END AS last_name,
       CASE WHEN comment_encrypted IS NULL OR comment_encrypted = '' THEN NULL ELSE decrypt_text(comment_encrypted, $2) END AS comment
     FROM users WHERE id = $1`,
    [entry.id, encryptionKey(hooks)]
  );
  const now = rows[0];
  if (!now) return skipped(entry, 'контакта больше нет');
  const after = entry.after || {};
  const same = ['first_name', 'last_name', 'comment'].every((key) => String(now[key] ?? '') === String(after[key] ?? ''));
  if (!same) return skipped(entry, 'контакт изменили после хода — не трогаю');
  await edit.writeContact(entry.id, entry.before || {}, hooks);
  return done(entry);
}

async function deletePage(entry, ctx, hooks) {
  let page;
  try {
    ({ row: page } = await edit.loadPage(ctx, entry.id, hooks));
  } catch {
    return skipped(entry, 'страницы уже нет');
  }
  if (page.status === 'published') return skipped(entry, 'страницу опубликовали — не удаляю');
  if (hooks.deletePage) {
    await hooks.deletePage(page.id);
    return done(entry);
  }
  const pageDeleteService = require('./pageDeleteService');
  const result = await pageDeleteService.deletePageFully(page.id);
  if (!result.ok && result.reason !== 'not_found') {
    throw new Error(`deletePageFully failed: ${result.reason || 'unknown'}`);
  }
  return done(entry);
}

async function deleteTable(entry, ctx, hooks) {
  let tableId;
  try {
    tableId = await edit.ownTable(entry.id, ctx.owner, hooks);
  } catch {
    return skipped(entry, 'таблицы уже нет');
  }
  const q = query(hooks);
  await q('DELETE FROM user_table_relations WHERE from_row_id IN (SELECT id FROM user_rows WHERE table_id = $1) OR to_table_id = $1', [tableId]);
  await q('DELETE FROM user_cell_values WHERE row_id IN (SELECT id FROM user_rows WHERE table_id = $1)', [tableId]);
  await q('DELETE FROM user_rows WHERE table_id = $1', [tableId]);
  await q('DELETE FROM user_columns WHERE table_id = $1', [tableId]);
  await q('DELETE FROM user_tables WHERE id = $1', [tableId]);
  return done(entry);
}

async function deleteColumns(entry, ctx, hooks) {
  let tableId;
  try {
    tableId = await edit.ownTable(entry.table_id, ctx.owner, hooks);
  } catch {
    return skipped(entry, 'таблицы уже нет');
  }
  await query(hooks)('DELETE FROM user_columns WHERE table_id = $1 AND id = ANY($2::int[])', [tableId, entry.ids || []]);
  await edit.afterTableChange(tableId, {}, hooks);
  return done(entry);
}

async function deleteRows(entry, ctx, hooks) {
  let tableId;
  try {
    tableId = await edit.ownTable(entry.table_id, ctx.owner, hooks);
  } catch {
    return skipped(entry, 'таблицы уже нет');
  }
  await query(hooks)('DELETE FROM user_rows WHERE table_id = $1 AND id = ANY($2::int[])', [tableId, entry.ids || []]);
  await edit.afterTableChange(tableId, { deletedRows: entry.ids || [] }, hooks);
  return done(entry);
}

async function deleteBroadcast(entry, ctx, hooks) {
  const broadcast = hooks.broadcast || require('./broadcastService');
  const campaign = await broadcast.getCampaignById(entry.id);
  if (!campaign || Number(campaign.sender_id) !== ctx.owner) return skipped(entry, 'рассылки уже нет');
  const sent = Number(campaign.success_count || 0) + Number(campaign.error_count || 0);
  if (['in_progress', 'completed'].includes(campaign.status) || sent > 0) return skipped(entry, 'рассылка уже отправлялась — не удаляю');
  await broadcast.deleteCampaigns([entry.id], { senderId: ctx.owner });
  return done(entry);
}

async function deleteNote(entry, ctx, hooks) {
  const memory = hooks.memory || require('./orchMemory');
  await memory.removeNote({ ownerUserId: ctx.owner, id: entry.id }, hooks);
  return done(entry);
}

async function deleteSchedule(entry, ctx, hooks) {
  const schedules = hooks.schedules || require('./orchSchedules');
  try {
    await schedules.remove({ ownerUserId: ctx.owner, id: entry.id }, hooks);
  } catch (e) {
    if (e.status === 404) return skipped(entry, 'задачи уже нет');
    throw e;
  }
  return done(entry, 'чат задачи остаётся в истории');
}

async function removeTagLinks(entry, ctx, hooks) {
  if (!ctx.resolver.hasActionPermission(ctx.access, require('../shared/permissions').PERMISSIONS.MANAGE_TAGS)) {
    return skipped(entry, 'нет права на системные теги');
  }
  const users = new Set();
  for (const pair of entry.pairs || []) {
    await query(hooks)('DELETE FROM user_tag_links WHERE user_id = $1 AND tag_id = $2', [pair.user_id, pair.tag_id]);
    users.add(pair.user_id);
  }
  for (const userId of users) {
    if (hooks.notifyTags) hooks.notifyTags(userId);
    else if (!process.env.NODE_TEST_CONTEXT) require('../wsHub').broadcastTagsUpdate(null, userId);
  }
  return done(entry);
}

const HANDLERS = {
  page: revertPage,
  cells: revertCells,
  rows: restoreRows,
  contact: revertContact,
  tag_links: removeTagLinks,
  created_page: deletePage,
  created_table: deleteTable,
  created_columns: deleteColumns,
  created_rows: deleteRows,
  created_broadcast: deleteBroadcast,
  created_note: deleteNote,
  created_schedule: deleteSchedule,
};

/** Откат с конца. Ошибка одного пункта не останавливает остальные. */
async function apply(entries = [], ownerUserId, hooks = {}) {
  if (!entries.length) throw fail('NOTHING_TO_UNDO', 'Этот ход ничего не менял');
  const ctx = await edit.viewer(ownerUserId, hooks);
  const results = [];
  for (const entry of [...entries].reverse()) {
    if (entry.kind === KEEP || entry.kind === IRREVERSIBLE) {
      results.push({ label: entry.label, status: entry.kind });
      continue;
    }
    const handler = HANDLERS[entry.kind];
    if (!handler) {
      results.push(skipped(entry, 'не умею отменять'));
      continue;
    }
    try {
      results.push(await handler(entry, ctx, hooks));
    } catch (e) {
      results.push({ label: entry.label, status: 'failed', reason: e.message || 'ошибка' });
    }
  }
  return results;
}

function undoable(entries = []) {
  return entries.some((entry) => entry.kind !== KEEP && entry.kind !== IRREVERSIBLE);
}

module.exports = {
  entryFor,
  plan,
  apply,
  undoable,
};
