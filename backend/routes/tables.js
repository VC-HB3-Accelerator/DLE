/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

// console.log('[DIAG][tables.js] Файл загружен:', __filename);

const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const ragPgvectorService = require('../services/ragPgvectorService');
const rulesMirror = require('../services/aiAssistantRulesMirrorService');
const { broadcastTableUpdate, broadcastTableRelationsUpdate } = require('../wsHub');

// Вспомогательная функция для получения ключа шифрования
function getEncryptionKey() {
  const encryptionUtils = require('../utils/encryptionUtils');
  return encryptionUtils.getEncryptionKey();
}

let createdByColumnReady = false;
async function ensureCreatedByColumn() {
  if (createdByColumnReady) return;
  await db.getQuery()(`
    ALTER TABLE user_tables
    ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  `);
  await db.getQuery()(`
    CREATE INDEX IF NOT EXISTS idx_user_tables_created_by
    ON user_tables (created_by)
    WHERE created_by IS NOT NULL
  `);
  createdByColumnReady = true;
}

function sessionUserId(req) {
  const raw = req.user?.id ?? req.session?.userId;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function resolveTableAccess(req, ownerId) {
  const me = sessionUserId(req);
  if (!me) {
    return { ok: false, status: 401, error: 'Требуется аутентификация' };
  }
  const accessResolver = require('../services/accessResolverService');
  const { requestWantsFreshAccess } = require('../middleware/permissions');
  const fresh = requestWantsFreshAccess(req);
  if (ownerId && Number.isInteger(Number(ownerId)) && Number(ownerId) > 0) {
    return accessResolver.assertCanAccessProfileOwnedData(me, Number(ownerId), { fresh });
  }
  const access = await accessResolver.resolveAccess(me, { fresh });
  return accessResolver.isPlatformEditor(access)
    ? { ok: true }
    : { ok: false, status: 403, error: 'Forbidden' };
}

async function isGlobalEditor(req) {
  return (await resolveTableAccess(req, null)).ok;
}

async function requirePlatformEditor(req, res, next) {
  try {
    if (await isGlobalEditor(req)) return next();
    return res.status(403).json({ error: 'Доступ запрещен' });
  } catch (error) {
    return next(error);
  }
}

/** Тот же ACL, что GET /:id: владелец / scope / global editor. */
async function assertCanMutateTable(req, tableId) {
  await ensureCreatedByColumn();
  const me = sessionUserId(req);
  if (!me) {
    return { ok: false, status: 401, error: 'Требуется аутентификация' };
  }
  const id = Number(tableId);
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Некорректный ID таблицы' };
  }
  const metaRes = await db.getQuery()(
    'SELECT created_by FROM user_tables WHERE id = $1',
    [id]
  );
  const tableMeta = metaRes.rows[0];
  if (!tableMeta) {
    return { ok: false, status: 404, error: 'Table not found' };
  }
  const ownerId = tableMeta.created_by != null ? Number(tableMeta.created_by) : null;
  return resolveTableAccess(req, ownerId);
}

async function denyUnlessTableAccess(req, res, tableId) {
  const gate = await assertCanMutateTable(req, tableId);
  if (!gate.ok) {
    res.status(gate.status || 403).json({ error: gate.error || 'Forbidden' });
    return false;
  }
  return true;
}

async function maybeRebuildFaqIndex(tableId) {
  if (!(await rulesMirror.isRagSourceTable(tableId))) return { skipped: true, count: 0 };
  return ragPgvectorService.rebuildFaqTable(tableId);
}

router.use((req, res, next) => {
  // console.log('Tables router received:', req.method, req.originalUrl);
  next();
});

// Список таблиц:
// ?owner=:id — таблицы профиля (TZ_PROFILE_OWNED_DATA);
// ?mine=1 — только созданные текущим пользователем;
// без mine/owner global видит все, domain — таблицы своего домена, own — свои.
router.get('/', async (req, res, next) => {
  try {
    await ensureCreatedByColumn();
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const me = sessionUserId(req);
    const accessResolver = require('../services/accessResolverService');
    const profileOwnerId = accessResolver.parseProfileOwnerId(req.query.owner);

    const params = [encryptionKey];
    let whereSql = '';
    let filterByDataScope = false;

    if (profileOwnerId) {
      const { requestWantsFreshAccess } = require('../middleware/permissions');
      const gate = await accessResolver.assertCanAccessProfileOwnedData(me, profileOwnerId, {
        fresh: requestWantsFreshAccess(req),
      });
      if (!gate.ok) {
        return res.status(gate.status || 403).json({ error: gate.error || 'Forbidden' });
      }
      whereSql = ' WHERE created_by = $2';
      params.push(profileOwnerId);
    } else {
      const wantMine = String(req.query.mine || '') === '1';
      const globalEditor = await isGlobalEditor(req);
      const forceAll = String(req.query.scope || '') === 'all' && globalEditor;
      if (wantMine) {
        if (!me) {
          return res.status(401).json({ error: 'Требуется аутентификация' });
        }
        whereSql = ' WHERE created_by = $2';
        params.push(me);
      } else if (!forceAll && !globalEditor) {
        if (!me) {
          return res.status(401).json({ error: 'Требуется аутентификация' });
        }
        whereSql = ' WHERE created_by IS NOT NULL';
        filterByDataScope = true;
      }
    }

    const result = await db.getQuery()(
      `SELECT id, created_at, updated_at, is_rag_source_id, created_by,
              decrypt_text(name_encrypted, $1) as name,
              decrypt_text(description_encrypted, $1) as description
       FROM user_tables${whereSql}
       ORDER BY id`,
      params
    );
    if (!filterByDataScope) return res.json(result.rows);

    const visible = [];
    for (const row of result.rows) {
      const gate = await resolveTableAccess(req, row.created_by);
      if (gate.ok) visible.push(row);
    }
    return res.json(visible);
  } catch (err) {
    next(err);
  }
});

// Создать новую таблицу (создатель = текущий пользователь)
router.post('/', requireAuth, async (req, res, next) => {
  try {
    await ensureCreatedByColumn();
    const { name, description, isRagSourceId } = req.body;
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const creatorId = sessionUserId(req);

    const result = await db.getQuery()(
      `INSERT INTO user_tables (name_encrypted, description_encrypted, is_rag_source_id, created_by)
       VALUES (encrypt_text($1, $4), encrypt_text($2, $4), $3, $5)
       RETURNING id, created_at, updated_at, is_rag_source_id, created_by`,
      [name, description || null, isRagSourceId || 2, encryptionKey, creatorId]
    );
    const row = result.rows[0];
    res.json({
      ...row,
      name,
      description: description || null,
    });
  } catch (err) {
    next(err);
  }
});

// Поиск таблицы по имени с тем же dataScope ACL, что у чтения самой таблицы.
router.get('/lookup', requireAuth, async (req, res, next) => {
  try {
    await ensureCreatedByColumn();
    const name = String(req.query.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'name is required' });
    }
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const result = await db.getQuery()(
      `SELECT id, created_at, updated_at, is_rag_source_id, created_by,
              decrypt_text(name_encrypted, $1) as name,
              decrypt_text(description_encrypted, $1) as description
       FROM user_tables
       WHERE decrypt_text(name_encrypted, $1) = $2
       ORDER BY id`,
      [encryptionKey, name]
    );
    const visible = [];
    for (const row of result.rows) {
      const gate = await resolveTableAccess(req, row.created_by);
      if (gate.ok) visible.push(row);
      if (visible.length === 5) break;
    }
    res.json(visible);
  } catch (err) {
    next(err);
  }
});

// Получить данные из таблицы is_rag_source с расшифровкой
router.get(
  '/rag-sources',
  requireAuth,
  requirePlatformEditor,
  async (req, res, next) => {
  try {
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const result = await db.getQuery()(
      'SELECT id, decrypt_text(name_encrypted, $1) as name FROM is_rag_source ORDER BY id',
      [encryptionKey]
    );
    
    res.json(result.rows);
  } catch (err) {
    // console.error('[RAG Sources] Error:', err);
    next(err);
  }
  }
);

// Получить структуру и данные таблицы (ACL по created_by / dataScope)
router.get('/:id', async (req, res, next) => {
  try {
    await ensureCreatedByColumn();
    const tableId = req.params.id;
    const me = sessionUserId(req);
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    const accessResolver = require('../services/accessResolverService');

    const metaRes = await db.getQuery()(
      `SELECT created_by,
              decrypt_text(name_encrypted, $2) as name,
              decrypt_text(description_encrypted, $2) as description
       FROM user_tables WHERE id = $1`,
      [tableId, encryptionKey]
    );
    const tableMeta = metaRes.rows[0];
    if (!tableMeta) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const ownerId = tableMeta.created_by != null ? Number(tableMeta.created_by) : null;
    if (ownerId && Number.isInteger(ownerId) && ownerId > 0) {
      const { requestWantsFreshAccess } = require('../middleware/permissions');
      const gate = await accessResolver.assertCanAccessProfileOwnedData(me, ownerId, {
        fresh: requestWantsFreshAccess(req),
      });
      if (!gate.ok) {
        // global editor без canViewContact на orphan — пускаем только self/global list already gated;
        // если created_by есть — строго assert
        return res.status(gate.status || 403).json({ error: gate.error || 'Forbidden' });
      }
    } else if (!(await isGlobalEditor(req))) {
      // таблицы без владельца — только global editor
      return res.status(403).json({ error: 'Forbidden' });
    }

    const [columnsResult, rowsResult, cellValuesResult] = await Promise.all([
      db.getQuery()('SELECT id, table_id, "order", created_at, updated_at, decrypt_text(name_encrypted, $2) as name, decrypt_text(type_encrypted, $2) as type, decrypt_text(placeholder_encrypted, $2) as placeholder_encrypted, options, placeholder FROM user_columns WHERE table_id = $1 ORDER BY "order" ASC, id ASC', [tableId, encryptionKey]),
      db.getQuery()('SELECT * FROM user_rows WHERE table_id = $1 ORDER BY id', [tableId]),
      db.getQuery()('SELECT id, row_id, column_id, created_at, updated_at, decrypt_text(value_encrypted, $2) as value FROM user_cell_values WHERE row_id IN (SELECT id FROM user_rows WHERE table_id = $1)', [tableId, encryptionKey])
    ]);

    res.json({
      name: tableMeta.name,
      description: tableMeta.description,
      created_by: tableMeta.created_by,
      columns: columnsResult.rows,
      rows: rowsResult.rows,
      cellValues: cellValuesResult.rows,
    });
  } catch (err) {
    next(err);
  }
});

// Вспомогательная функция для генерации плейсхолдера
function generatePlaceholder(name, existingPlaceholders = []) {
  // Транслитерация (упрощённая)
  const cyrillicToLatinMap = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
  };
  let translit = name.toLowerCase().split('').map(ch => {
    if (cyrillicToLatinMap[ch]) return cyrillicToLatinMap[ch];
    if (/[a-z0-9]/.test(ch)) return ch;
    if (ch === ' ') return '_';
    if (ch === '-') return '_';
    return '';
  }).join('');
  translit = translit.replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  
  // Если translit пустой, используем fallback
  if (!translit) {
    translit = 'column';
  }
  
  let base = translit;
  let candidate = base;
  let i = 1;
  
  // Генерируем уникальный плейсхолдер
  while (existingPlaceholders.includes(candidate)) {
    candidate = `${base}_${i}`;
    i++;
    // Защита от бесконечного цикла
    if (i > 1000) {
      candidate = `${base}_${Date.now()}`;
      break;
    }
  }
  
  return candidate;
}

// Добавить столбец (доступно всем)
router.post('/:id/columns', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const { name, type, options, order, tagIds, purpose } = req.body;
    let finalOptions = options || {};
    if (type === 'tags' && Array.isArray(tagIds)) {
      finalOptions.tagIds = tagIds;
    }
    if (purpose) {
      finalOptions.purpose = purpose;
    }
    
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    // Получаем уже существующие плейсхолдеры во всей базе данных
    const existing = (await db.getQuery()('SELECT placeholder FROM user_columns WHERE placeholder IS NOT NULL', [])).rows;
    const existingPlaceholders = existing.map(c => c.placeholder).filter(Boolean);
    const placeholder = generatePlaceholder(name, existingPlaceholders);
    const result = await db.getQuery()(
      'INSERT INTO user_columns (table_id, name_encrypted, type_encrypted, placeholder_encrypted, "order", placeholder, options) VALUES ($1, encrypt_text($2, $7), encrypt_text($3, $7), encrypt_text($6, $7), $4, $5, $8) RETURNING *',
      [tableId, name, type, order || 0, placeholder, placeholder, encryptionKey, JSON.stringify(finalOptions)]
    );
    res.json(result.rows[0]);
    broadcastTableUpdate(tableId);
  } catch (err) {
    next(err);
  }
});

// Добавить строку (доступно всем)
router.post('/:id/rows', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const result = await db.getQuery()(
      'INSERT INTO user_rows (table_id) VALUES ($1) RETURNING *',
      [tableId]
    );
    // console.log('[DEBUG][addRow] result.rows[0]:', result.rows[0]);
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    // Получаем все строки и значения для upsert
    const rows = (await db.getQuery()('SELECT r.id as row_id, decrypt_text(c.value_encrypted, $2) as text, decrypt_text(c2.value_encrypted, $2) as answer FROM user_rows r LEFT JOIN user_cell_values c ON c.row_id = r.id AND c.column_id = 1 LEFT JOIN user_cell_values c2 ON c2.row_id = r.id AND c2.column_id = 2 WHERE r.table_id = $1', [tableId, encryptionKey])).rows;
    const upsertRows = rows.filter(r => r.row_id && r.text).map(r => ({ row_id: r.row_id, text: r.text, metadata: { answer: r.answer } }));
    // console.log('[DEBUG][upsertRows]', upsertRows);
        if (upsertRows.length > 0) {
          try {
            await maybeRebuildFaqIndex(tableId);
          } catch (idxErr) {
            console.error('[tables] pgvector rebuild after addRow:', idxErr.message);
          }
        }
    // console.log('[DEBUG][addRow] res.json:', result.rows[0]);
    res.json(result.rows[0]);
    broadcastTableUpdate(tableId);
  } catch (err) {
    next(err);
  }
});

// Получить строки таблицы с фильтрацией по продукту, тегам и связям
router.get('/:id/rows', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const { product, tags, ...relationFilters } = req.query; // tags = "B2B,VIP", relation_{colId}=rowId
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    // Получаем все столбцы, строки и значения ячеек
    const columns = (await db.getQuery()('SELECT id, table_id, "order", created_at, updated_at, decrypt_text(name_encrypted, $2) as name, decrypt_text(type_encrypted, $2) as type, decrypt_text(placeholder_encrypted, $2) as placeholder_encrypted, placeholder FROM user_columns WHERE table_id = $1', [tableId, encryptionKey])).rows;
    const rows = (await db.getQuery()('SELECT * FROM user_rows WHERE table_id = $1', [tableId])).rows;
    const cellValues = (await db.getQuery()('SELECT id, row_id, column_id, created_at, updated_at, decrypt_text(value_encrypted, $2) as value FROM user_cell_values WHERE row_id IN (SELECT id FROM user_rows WHERE table_id = $1)', [tableId, encryptionKey])).rows;

    // Находим id нужных колонок
    const productCol = columns.find(c => c.options && c.options.purpose === 'product');
    const tagsCol = columns.find(c => c.options && c.options.purpose === 'userTags');

    // Собираем строки с нужными полями
    const data = rows.map(row => {
      const cells = cellValues.filter(cell => cell.row_id === row.id);
      return {
        id: row.id,
        product: cells.find(c => c.column_id === productCol?.id)?.value,
        userTags: cells.find(c => c.column_id === tagsCol?.id)?.value,
        // ... другие поля при необходимости
      };
    });

    // Фильтрация на сервере (старое)
    let filtered = data;
    if (product) {
      filtered = filtered.filter(r => r.product === product);
    }
    if (tags) {
      const tagArr = tags.split(',').map(t => t.trim());
      filtered = filtered.filter(r =>
        tagArr.some(tag => (r.userTags || '').split(',').map(t => t.trim()).includes(tag))
      );
    }

    // Новая фильтрация по relation/multiselect/lookup
    const relationFilterKeys = Object.keys(relationFilters).filter(k => k.startsWith('relation_') || k.startsWith('multiselect_') || k.startsWith('lookup_'));
    if (relationFilterKeys.length > 0) {
      // Получаем все связи для строк этой таблицы
      const rowIds = filtered.map(r => r.id);
      const rels = (await db.getQuery()(
        'SELECT * FROM user_table_relations WHERE from_row_id = ANY($1)', [rowIds]
      )).rows;
      for (const key of relationFilterKeys) {
        const [type, colId] = key.split('_');
        const filterVals = (relationFilters[key] || '').split(',').map(v => v.trim()).filter(Boolean);
        if (!colId || !filterVals.length) continue;
        filtered = filtered.filter(r => {
          const relsForRow = rels.filter(rel => String(rel.from_row_id) === String(r.id) && String(rel.column_id) === colId);
          if (type === 'relation' || type === 'lookup') {
            // Обычная связь: хотя бы одна связь с нужным to_row_id
            return relsForRow.some(rel => filterVals.includes(String(rel.to_row_id)));
          } else if (type === 'multiselect') {
            // Мультивыбор: все значения должны быть среди связей
            const rowVals = relsForRow.map(rel => String(rel.to_row_id));
            return filterVals.every(val => rowVals.includes(val));
          }
          return true;
        });
      }
    }

    res.json(filtered);
  } catch (err) {
    next(err);
  }
});



// Создать/обновить значение ячейки (upsert) (доступно всем)
router.post('/cell', requireAuth, async (req, res, next) => {
  try {
    const { row_id, column_id, value } = req.body;
    const rowMeta = (await db.getQuery()('SELECT table_id FROM user_rows WHERE id = $1', [row_id])).rows[0];
    if (!rowMeta) {
      return res.status(404).json({ error: 'Row not found' });
    }
    if (!(await denyUnlessTableAccess(req, res, rowMeta.table_id))) return;
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const result = await db.getQuery()(
      `INSERT INTO user_cell_values (row_id, column_id, value_encrypted) VALUES ($1, $2, encrypt_text($3, $4))
       ON CONFLICT (row_id, column_id) DO UPDATE SET value_encrypted = encrypt_text($3, $4), updated_at = NOW()
       RETURNING *`,
      [row_id, column_id, value, encryptionKey]
    );
    
    // Получаем table_id
    const table = (await db.getQuery()('SELECT table_id FROM user_rows WHERE id = $1', [row_id])).rows[0];
    if (table) {
      const tableId = table.table_id;
      
      // Получаем всю строку для upsert
      const rowData = (await db.getQuery()('SELECT r.id as row_id, decrypt_text(c.value_encrypted, $2) as text, decrypt_text(c2.value_encrypted, $2) as answer FROM user_rows r LEFT JOIN user_cell_values c ON c.row_id = r.id AND c.column_id = 1 LEFT JOIN user_cell_values c2 ON c2.row_id = r.id AND c2.column_id = 2 WHERE r.id = $1', [row_id, encryptionKey])).rows[0];
      if (rowData) {
        const upsertRows = [{ row_id: rowData.row_id, text: rowData.text, metadata: { answer: rowData.answer } }].filter(r => r.row_id && r.text);
        console.log('[DEBUG][upsertRows]', upsertRows);
        if (upsertRows.length > 0) {
          try {
            await maybeRebuildFaqIndex(tableId);
          } catch (idxErr) {
            console.error('[tables] pgvector rebuild after cell:', idxErr.message);
          }
        }
      }

      try {
        await rulesMirror.syncTableRowToRule(tableId, row_id);
      } catch (syncErr) {
        console.warn('[tables] sync правил из ячейки:', syncErr.message);
      }
      
      // Отправляем WebSocket уведомление об обновлении таблицы
      const { broadcastTableUpdate } = require('../wsHub');
      broadcastTableUpdate(tableId);
    }
    
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// Удалить строку (доступно всем)
router.delete('/row/:rowId', requireAuth, async (req, res, next) => {
  try {
    const rowId = req.params.rowId;
    // Получаем table_id
    const table = (await db.getQuery()('SELECT table_id FROM user_rows WHERE id = $1', [rowId])).rows[0];
    
    if (!table) {
      return res.status(404).json({ error: 'Row not found' });
    }
    if (!(await denyUnlessTableAccess(req, res, table.table_id))) return;
    
    const tableId = table.table_id;

    try {
      await rulesMirror.deleteRuleIfMirrorRow(tableId, rowId);
    } catch (syncErr) {
      console.warn('[tables] sync удаления правила:', syncErr.message);
    }
    
    // Удаляем строку
    await db.getQuery()('DELETE FROM user_rows WHERE id = $1', [rowId]);

    try {
      const contactViewerTagsService = require('../services/contactViewerTagsService');
      await contactViewerTagsService.cascadeDeleteTagRow(tableId, rowId);
    } catch (cascadeErr) {
      console.warn('[tables] cascade personal tags:', cascadeErr.message);
    }
    
    // Получаем все строки для rebuild
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const rows = (await db.getQuery()('SELECT r.id as row_id, decrypt_text(c.value_encrypted, $2) as text, decrypt_text(c2.value_encrypted, $2) as answer FROM user_rows r LEFT JOIN user_cell_values c ON c.row_id = r.id AND c.column_id = 1 LEFT JOIN user_cell_values c2 ON c2.row_id = r.id AND c2.column_id = 2 WHERE r.table_id = $1', [tableId, encryptionKey])).rows;
    const rebuildRows = rows.filter(r => r.row_id && r.text).map(r => ({ row_id: r.row_id, text: r.text, metadata: { answer: r.answer } }));
    console.log('[DEBUG][rebuildRows]', rebuildRows);
    if (rebuildRows.length > 0) {
      try {
        await maybeRebuildFaqIndex(tableId);
      } catch (idxErr) {
        console.error('[tables] pgvector rebuild after delete row:', idxErr.message);
      }
    }
    
    // Отправляем WebSocket уведомление об обновлении таблицы
    const { broadcastTableUpdate } = require('../wsHub');
    broadcastTableUpdate(tableId);
    
    res.json({ success: true });
  } catch (err) {
    console.error('[DELETE /row/:rowId] Error:', err);
    next(err);
  }
});

// Удалить столбец (доступно всем)
router.delete('/column/:columnId', requireAuth, async (req, res, next) => {
  try {
    const columnId = req.params.columnId;
    
    // Получаем информацию о столбце перед удалением
    const columnInfo = (await db.getQuery()('SELECT table_id FROM user_columns WHERE id = $1', [columnId])).rows[0];
    if (!columnInfo) {
      return res.status(404).json({ error: 'Column not found' });
    }
    if (!(await denyUnlessTableAccess(req, res, columnInfo.table_id))) return;
    // 1. Удаляем relations, связанные с этим столбцом
    await db.getQuery()('DELETE FROM user_table_relations WHERE column_id = $1', [columnId]);
    
    // 2. Удаляем все значения ячеек для этого столбца
    await db.getQuery()('DELETE FROM user_cell_values WHERE column_id = $1', [columnId]);
    
    // 3. Удаляем сам столбец
    await db.getQuery()('DELETE FROM user_columns WHERE id = $1', [columnId]);
    
    // Отправляем WebSocket уведомление об обновлении таблицы
    broadcastTableUpdate(columnInfo.table_id);
    
    res.json({ success: true });
  } catch (err) {
    console.error('[DELETE /column/:columnId] Error:', err);
    next(err);
  }
});

// PATCH для обновления столбца (доступно всем)
router.patch('/column/:columnId', requireAuth, async (req, res, next) => {
  try {
    const columnId = req.params.columnId;
    const { name, type, options, order, placeholder } = req.body;
    // Получаем table_id для проверки уникальности плейсхолдера
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const colInfo = (await db.getQuery()('SELECT table_id, decrypt_text(name_encrypted, $2) as name FROM user_columns WHERE id = $1', [columnId, encryptionKey])).rows[0];
    if (!colInfo) return res.status(404).json({ error: 'Column not found' });
    if (!(await denyUnlessTableAccess(req, res, colInfo.table_id))) return;
    let newPlaceholder = placeholder;
    if (name !== undefined && !placeholder) {
      // Если имя меняется и плейсхолдер не передан — генерируем новый
      const existing = (await db.getQuery()('SELECT placeholder FROM user_columns WHERE table_id = $1 AND id != $2', [colInfo.table_id, columnId])).rows;
      const existingPlaceholders = existing.map(c => c.placeholder).filter(Boolean);
      newPlaceholder = generatePlaceholder(name, existingPlaceholders);
    }
    // Построение динамического запроса
    const updates = [];
    const values = [];
    let paramIndex = 1;
    if (name !== undefined) {
      updates.push(`name = $${paramIndex++}`);
      values.push(name);
    }
    if (type !== undefined) {
      updates.push(`type = $${paramIndex++}`);
      values.push(type);
    }
    if (options !== undefined) {
      updates.push(`options = $${paramIndex++}`);
      values.push(options ? JSON.stringify(options) : null);
    }
    if (order !== undefined) {
      updates.push(`"order" = $${paramIndex++}`);
      values.push(order);
    }
    if (newPlaceholder !== undefined) {
      updates.push(`placeholder = $${paramIndex++}`);
      values.push(newPlaceholder);
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }
    updates.push(`updated_at = NOW()`);
    values.push(columnId);
    const query = `UPDATE user_columns SET ${updates.join(', ')} WHERE id = $${paramIndex} RETURNING *`;
    const result = await db.getQuery()(query, values);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Column not found' });
    }
    res.json(result.rows[0]);
    broadcastTableUpdate(colInfo.table_id);
  } catch (err) {
    next(err);
  }
});

// PATCH: обновить название/описание таблицы (доступно всем)
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const { name, description, isRagSourceId } = req.body;
    const result = await db.getQuery()(
      `UPDATE user_tables SET 
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        is_rag_source_id = COALESCE($3, is_rag_source_id),
        updated_at = NOW()
      WHERE id = $4 RETURNING *`,
      [name, description, isRagSourceId, tableId]
    );
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// PATCH: массовое обновление порядка строк (order)
router.patch('/:id/rows/order', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const { order } = req.body; // order: [{rowId, order}, ...]
    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'order должен быть массивом' });
    }
    for (const item of order) {
      if (!item.rowId || typeof item.order !== 'number') continue;
      await db.getQuery()(
        'UPDATE user_rows SET "order" = $1, updated_at = NOW() WHERE id = $2 AND table_id = $3',
        [item.order, item.rowId, tableId]
      );
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Получить id колонок с purpose 'question' и 'answer'
async function getQuestionAnswerColumnIds(tableId) {
  const { rows } = await db.getQuery()(
    `SELECT id, options FROM user_columns WHERE table_id = $1`, [tableId]
  );
  let questionCol = null, answerCol = null;
  for (const col of rows) {
    if (col.options && col.options.purpose === 'question') questionCol = col.id;
    if (col.options && col.options.purpose === 'answer') answerCol = col.id;
  }
  return { questionCol, answerCol };
}

// Пересобрать векторный индекс для таблицы (только для админа)
router.post('/:id/rebuild-index', requireAuth, async (req, res, next) => {
  try {
    if (!req.session.userAccessLevel?.hasAccess) {
      return res.status(403).json({ error: 'Доступ только для администратора' });
    }
    
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const tableId = req.params.id;
    const { questionCol, answerCol } = await getQuestionAnswerColumnIds(tableId);
    if (!questionCol || !answerCol) {
      return res.status(400).json({ error: 'Не найдены колонки с вопросами и ответами' });
    }
    
    const rows = (await db.getQuery()(
      `SELECT r.id as row_id, 
              decrypt_text(c.value_encrypted, $4) as text, 
              decrypt_text(c2.value_encrypted, $4) as answer
       FROM user_rows r
       LEFT JOIN user_cell_values c ON c.row_id = r.id AND c.column_id = $2
       LEFT JOIN user_cell_values c2 ON c2.row_id = r.id AND c2.column_id = $3
       WHERE r.table_id = $1`,
      [tableId, questionCol, answerCol, encryptionKey]
    )).rows;
    
    const rebuildRows = rows.filter(r => r.row_id && r.text).map(r => ({
      row_id: r.row_id,
      text: r.answer ? `${r.text}\n${r.answer}` : r.text,
      metadata: { answer: r.answer, question: r.text }
    }));
    
    console.log('[DEBUG][rebuildRows]', rebuildRows);
    
    if (rebuildRows.length > 0) {
      const result = await maybeRebuildFaqIndex(tableId);
      const count = result && typeof result.count === 'number' ? result.count : rebuildRows.length;
      res.json({ success: true, count, engine: 'pgvector' });
    } else {
      res.status(400).json({ error: 'Нет валидных строк для индексации' });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE: удалить таблицу и каскадно все связанные строки/столбцы/ячейки (доступно всем)
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    if (!req.session.userAccessLevel?.hasAccess) {
      return res.status(403).json({ error: 'Удаление доступно только администраторам' });
    }
    
    const tableId = Number(req.params.id);
    
    // Проверяем наличие таблицы перед удалением
    const tableExists = (await db.getQuery()('SELECT id FROM user_tables WHERE id = $1', [tableId])).rows[0];
    if (!tableExists) {
      return res.status(404).json({ error: 'Table not found' });
    }
    
    // Удаляем все связанные данные в правильном порядке
    // 1. Удаляем все relations, где эта таблица является источником или целью
    await db.getQuery()('DELETE FROM user_table_relations WHERE from_row_id IN (SELECT id FROM user_rows WHERE table_id = $1) OR to_table_id = $1', [tableId]);
    
    // 2. Удаляем все значения ячеек для строк этой таблицы
    await db.getQuery()('DELETE FROM user_cell_values WHERE row_id IN (SELECT id FROM user_rows WHERE table_id = $1)', [tableId]);
    
    // 3. Удаляем все строки таблицы
    await db.getQuery()('DELETE FROM user_rows WHERE table_id = $1', [tableId]);
    
    // 4. Удаляем все столбцы таблицы
    await db.getQuery()('DELETE FROM user_columns WHERE table_id = $1', [tableId]);
    
    // 5. Удаляем саму таблицу
    const result = await db.getQuery()('DELETE FROM user_tables WHERE id = $1 RETURNING *', [tableId]);
    
    res.json({ success: true, deleted: result.rowCount });
  } catch (err) {
    console.error('[DELETE /:id] Error:', err);
    next(err);
  }
});

// Получить связи для строки (relation/multiselect/lookup)
router.get('/:tableId/row/:rowId/relations', requireAuth, async (req, res, next) => {
  try {
    const { tableId, rowId } = req.params;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const relations = (await db.getQuery()(
      'SELECT * FROM user_table_relations WHERE from_row_id = $1',
      [rowId]
    )).rows;
    res.json(relations);
  } catch (err) {
    next(err);
  }
});

// Добавить связь (relation/multiselect/lookup)
router.post('/:tableId/row/:rowId/relations', requireAuth, async (req, res, next) => {
  try {
    const { tableId, rowId } = req.params;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    const { column_id, to_table_id, to_row_ids } = req.body;
    
    // Если передается массив to_row_ids - это массовое обновление
    if (Array.isArray(to_row_ids)) {
      // Удаляем старые связи для этого столбца
      await db.getQuery()('DELETE FROM user_table_relations WHERE from_row_id = $1 AND column_id = $2', [rowId, column_id]);
      
      // Добавляем новые связи
      if (to_row_ids.length > 0) {
        const values = to_row_ids.map((to_row_id, index) => 
          `($1, $2, $3, $${index + 4})`
        ).join(', ');
        
        const params = [rowId, column_id, to_table_id, ...to_row_ids];
        const result = await db.getQuery()(
          `INSERT INTO user_table_relations (from_row_id, column_id, to_table_id, to_row_id)
           VALUES ${values} RETURNING *`,
          params
        );
        
        // Отправляем WebSocket уведомление
        const { broadcastTagsUpdate } = require('../wsHub');
        broadcastTagsUpdate(null, rowId);
        try {
          await rulesMirror.syncTableRowToRule(tableId, rowId);
        } catch (syncErr) {
          console.warn('[tables] sync правил из relations:', syncErr.message);
        }
        res.json(result.rows);
      } else {
        try {
          await rulesMirror.syncTableRowToRule(tableId, rowId);
        } catch (syncErr) {
          console.warn('[tables] sync правил из relations:', syncErr.message);
        }
        res.json([]);
      }
    } else {
      // Одиночная связь
      const { to_row_id } = req.body;
      const result = await db.getQuery()(
        `INSERT INTO user_table_relations (from_row_id, column_id, to_table_id, to_row_id)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [rowId, column_id, to_table_id, to_row_id]
      );
      
      // Отправляем WebSocket уведомление
      const { broadcastTagsUpdate } = require('../wsHub');
      broadcastTagsUpdate(null, rowId);
      try {
        await rulesMirror.syncTableRowToRule(tableId, rowId);
      } catch (syncErr) {
        console.warn('[tables] sync правил из relations:', syncErr.message);
      }
      res.json(result.rows[0]);
    }
  } catch (err) {
    console.error('[POST /:tableId/row/:rowId/relations] Error:', err);
    next(err);
  }
});

// Удалить связь
router.delete('/:tableId/row/:rowId/relations/:relationId', requireAuth, async (req, res, next) => {
  try {
    const { tableId, rowId, relationId } = req.params;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    await db.getQuery()('DELETE FROM user_table_relations WHERE id = $1', [relationId]);
    try {
      await rulesMirror.syncTableRowToRule(tableId, rowId);
    } catch (syncErr) {
      console.warn('[tables] sync правил после удаления связи:', syncErr.message);
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// --- Массовое обновление связей для multiselect-relation ---
// ПРИМЕЧАНИЕ: Для работы с тегами используйте /api/tags/user/:rowId/multirelations
// Этот endpoint удален для избежания дублирования

// Получить плейсхолдеры для всех столбцов таблицы
router.get('/:id/placeholders', requireAuth, async (req, res, next) => {
  try {
    const tableId = req.params.id;
    if (!(await denyUnlessTableAccess(req, res, tableId))) return;
    // Получаем ключ шифрования через унифицированную утилиту
    const encryptionUtils = require('../utils/encryptionUtils');
    const encryptionKey = encryptionUtils.getEncryptionKey();
    
    const columns = (await db.getQuery()('SELECT id, decrypt_text(name_encrypted, $2) as name, placeholder FROM user_columns WHERE table_id = $1', [tableId, encryptionKey])).rows;
    res.json(columns.map(col => ({
      id: col.id,
      name: col.name,
      placeholder: col.placeholder
    })));
  } catch (err) {
    next(err);
  }
});

// Получить все плейсхолдеры по всем пользовательским таблицам
router.get('/placeholders/all', requireAuth, async (req, res, next) => {
  try {
    const encryptedDb = require('../services/encryptedDatabaseService');
    
    // Получаем все колонки с плейсхолдерами
    const columns = await encryptedDb.getData('user_columns', {});
    
    // Фильтруем только те, у которых есть плейсхолдеры
    const columnsWithPlaceholders = columns.filter(col => col.placeholder && col.placeholder !== '');
    
    // Получаем информацию о таблицах
    const tables = await encryptedDb.getData('user_tables', {});
    const tableMap = {};
    tables.forEach(table => {
      tableMap[table.id] = table.name;
    });
    
    // Формируем результат
    const allowedTableIds = new Set();
    for (const table of tables) {
      const gate = await resolveTableAccess(req, table.created_by);
      if (gate.ok) allowedTableIds.add(Number(table.id));
    }

    const result = columnsWithPlaceholders
      .filter((col) => allowedTableIds.has(Number(col.table_id)))
      .map(col => ({
      column_id: col.id,
      column_name: col.name,
      placeholder: col.placeholder,
      table_id: col.table_id,
      table_name: tableMap[col.table_id] || `Таблица ${col.table_id}`
      }));
    
    res.json(result);
  } catch (err) {
    console.error('[Placeholders] Error:', err);
    next(err);
  }
});

module.exports = router;