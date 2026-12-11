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

// Текст ячейки для режима просмотра — та же логика, что у TableCell, но без компонента на ячейку.

export const RELATED_COLUMN_TYPES = new Set(['relation', 'lookup', 'multiselect-relation']);
export const ROW_RELATION_TYPES = new Set(['lookup', 'multiselect-relation']);

function parseJsonArray(val) {
  if (typeof val !== 'string' || val[0] !== '[') return null;
  try {
    const arr = JSON.parse(val);
    return Array.isArray(arr) ? arr : null;
  } catch {
    return null;
  }
}

export function labelsKey(tableId, columnId) {
  return `${tableId}:${columnId}`;
}

/** Map<String(rowId), display> для столбца связанной таблицы. */
export function buildRelatedLabels(tableData, columnId, idFallback) {
  const labels = new Map();
  if (!tableData || !Array.isArray(tableData.rows)) return labels;
  const colId = columnId || tableData.columns?.[0]?.id;
  const byRow = new Map();
  for (const c of tableData.cellValues || []) {
    if (c.column_id === colId) byRow.set(c.row_id, c.value);
  }
  for (const row of tableData.rows) {
    const value = byRow.get(row.id);
    labels.set(String(row.id), value != null && value !== '' ? String(value) : idFallback(row.id));
  }
  return labels;
}

function relatedRowIds(relations, column) {
  const relTableId = String(column.options?.relatedTableId);
  return (relations || [])
    .filter(r => String(r.column_id) === String(column.id) && String(r.to_table_id) === relTableId)
    .map(r => String(r.to_row_id));
}

/**
 * @param {object} column
 * @param {object|null} cell — { value }
 * @param {{ relatedLabels: Map, relations: Array|undefined, idFallback: Function }} ctx
 */
export function cellDisplayText(column, cell, ctx) {
  const value = cell ? cell.value : null;
  const opts = column.options || {};
  switch (column.type) {
    case 'multiselect': {
      const options = Array.isArray(opts.options) ? opts.options : [];
      const values = parseJsonArray(value) || [];
      return options.filter(o => values.includes(o)).join(', ');
    }
    case 'relation': {
      if (value == null || value === '') return '';
      const labels = ctx.relatedLabels.get(labelsKey(opts.relatedTableId, opts.relatedColumnId));
      return labels?.get(String(value)) || '';
    }
    case 'lookup':
    case 'multiselect-relation': {
      if (!opts.relatedTableId || !opts.relatedColumnId) return '';
      const labels = ctx.relatedLabels.get(labelsKey(opts.relatedTableId, opts.relatedColumnId));
      const ids = relatedRowIds(ctx.relations, column);
      if (column.type === 'lookup') {
        return ids.map(id => labels?.get(id) || ctx.idFallback(id)).join(', ');
      }
      return ids.map(id => labels?.get(id)).filter(Boolean).join(', ');
    }
    default: {
      if (value == null) return '';
      const arr = parseJsonArray(value);
      return arr ? arr.map(String).join(', ') : String(value);
    }
  }
}
