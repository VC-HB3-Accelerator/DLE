<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  
  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.
  
  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<template>
  <div class="user-table-header" v-if="tableMeta">
    <h2>{{ tableMeta.name }}</h2>
    <div class="table-desc">{{ tableMeta.description }}</div>
    <div class="table-header-actions btn-row">
      <button
        v-if="canEditData"
        type="button"
        class="btn btn-danger"
        :disabled="!selectedRows.length"
        @click="deleteSelectedRows"
      >{{ t('tables.common.deleteSelected') }}</button>
      <span v-if="selectedRows.length" class="selection-hint">{{ t('tables.common.selected', { count: selectedRows.length }) }}</span>
      <button
        v-if="canEditData"
        type="button"
        class="btn btn-primary"
        @click="rebuildIndex"
        :disabled="rebuilding"
      >
        {{ rebuilding ? t('tables.common.rebuilding') : t('tables.common.rebuildIndex') }}
      </button>
      <button type="button" class="btn btn-outline" @click="resetFilters">{{ t('tables.common.resetFilters') }}</button>
      <template v-for="def in relationFilterDefs" :key="def.col.id">
        <el-select
          v-model="relationFilters[def.filterKey]"
          :multiple="def.isMulti"
          filterable
          clearable
          :placeholder="def.col.name"
          class="relation-filter-select"
        >
          <el-option v-for="opt in def.options" :key="opt.id" :label="opt.display" :value="opt.id" />
        </el-select>
      </template>
    </div>
    <span v-if="rebuildStatus" :class="['rebuild-status', rebuildStatus.success ? 'success' : 'error']">
      {{ rebuildStatus.message }}
    </span>
  </div>
  <!-- Удаляю .table-filters-el -->
  <div ref="tableWrapperRef" class="notion-table-wrapper">
    <el-auto-resizer>
      <template #default="{ width, height }">
        <el-table-v2
          ref="tableRef"
          :columns="v2Columns"
          :data="v2Data"
          :width="width"
          :height="height"
          :estimated-row-height="ESTIMATED_ROW_HEIGHT"
          :header-height="HEADER_HEIGHT"
          row-key="_k"
          fixed
          @scroll="scheduleEditorPosition"
        >
          <template #header-cell="{ column }">
            <label v-if="column.key === SELECT_KEY" class="v2-select">
              <input
                type="checkbox"
                :checked="allRowsSelected"
                :indeterminate="someRowsSelected"
                @change="toggleSelectAll($event.target.checked)"
              />
            </label>
            <template v-else-if="column.key === ACTIONS_KEY">
              <button v-if="canEditData" class="add-col-btn" @click.stop="openAddMenu($event)" :title="t('tables.common.add')">
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="11" cy="11" r="10" fill="var(--theme-surface)" stroke="currentColor"/>
                  <rect x="10" y="5.5" width="2" height="11" rx="1" fill="currentColor"/>
                  <rect x="5.5" y="10" width="11" height="2" rx="1" fill="currentColor"/>
                </svg>
              </button>
            </template>
            <div v-else class="v2-header-cell">
              <template v-if="editingCol && editingCol.id === column.colId">
                <input
                  v-model="colEditValue"
                  class="notion-input v2-header-input"
                  @keyup.enter="saveColEdit(editingCol)"
                  @keyup.esc="cancelColEdit"
                />
                <button type="button" class="v2-header-btn" :title="t('tables.common.save')" @click="saveColEdit(editingCol)">✓</button>
                <button type="button" class="v2-header-btn" :title="t('tables.common.cancel')" @click="cancelColEdit">✕</button>
              </template>
              <template v-else>
                <span class="v2-header-title" :title="column.title">{{ column.title }}</span>
                <button v-if="canEditData" class="col-menu" @click.stop="openColMenu(colById.get(column.colId), $event)">⋮</button>
              </template>
              <span class="col-resize-handle" @pointerdown.stop.prevent="startColResize(column.colId, $event)" />
            </div>
          </template>
          <template #cell="{ column, rowData }">
            <label v-if="column.key === SELECT_KEY" class="v2-select">
              <input
                type="checkbox"
                :checked="selectedSet.has(rowData.id)"
                @change="toggleRowSelected(rowData.id, $event.target.checked)"
              />
            </label>
            <template v-else-if="column.key === ACTIONS_KEY">
              <button v-if="canEditData" class="row-menu" @click.stop="openRowMenu(rowData.id, $event)">⋮</button>
            </template>
            <div
              v-else
              class="v2-cell"
              :class="{
                'is-editable': canEditData && column.colType !== 'lookup',
                'is-editing': isEditingCell(rowData.id, column.colId)
              }"
              :data-cell="rowData.id + ':' + column.colId"
              @click="openCellEditor(rowData.id, column.colId)"
            >
              <template v-if="cellTexts.get(rowData.id + ':' + column.colId)">{{ cellTexts.get(rowData.id + ':' + column.colId) }}</template>
              <span v-else-if="canEditData && column.colType !== 'lookup'" class="v2-cell-plus" :title="t('tables.common.add')">+</span>
              <span v-else class="v2-cell-empty">—</span>
            </div>
          </template>
          <template #empty>
            <div class="v2-empty">{{ loading ? t('common.loading') : t('tables.common.noDataToDisplay') }}</div>
          </template>
        </el-table-v2>
      </template>
    </el-auto-resizer>
    <teleport to="body">
      <div v-if="showAddMenu" class="context-menu" :style="addMenuStyle">
        <button class="menu-item" @click="addColumn">{{ t('tables.common.addColumn') }}</button>
        <button class="menu-item" @click="addRow">{{ t('tables.common.addRow') }}</button>
      </div>
    </teleport>
    <teleport to="body">
      <div v-if="openedRow" class="context-menu" :style="rowMenuStyle">
        <button class="menu-item" @click="addRowAfter(openedRow)">{{ t('tables.common.addRow') }}</button>
        <button class="menu-item" @click="moveRowUp(openedRow)" :disabled="rows.findIndex(r => r.id === openedRow.id) === 0">{{ t('tables.common.moveUp') }}</button>
        <button class="menu-item" @click="moveRowDown(openedRow)" :disabled="rows.findIndex(r => r.id === openedRow.id) === rows.length - 1">{{ t('tables.common.moveDown') }}</button>
        <button class="menu-item danger" @click="deleteRow(openedRow)">{{ t('tables.common.delete') }}</button>
      </div>
    </teleport>
    <teleport to="body">
      <div
        v-if="editingCell && editingColumn"
        ref="editorPanelRef"
        class="cell-editor-panel"
        :style="editorStyle"
        @keydown.esc.stop="closeCellEditor"
      >
        <div class="cell-editor-title">{{ editingColumn.name }}</div>
        <TableCell
          :key="editingCell.rowId + ':' + editingColumn.id"
          :row-id="editingCell.rowId"
          :column="editingColumn"
          :cell="cellIndex.get(editingCell.rowId + ':' + editingColumn.id) ?? null"
          auto-edit
          @update="onEditorUpdate"
          @close="closeCellEditor"
        />
      </div>
    </teleport>
    <teleport to="body">
      <div v-if="openedColMenuId" class="context-menu" :style="colMenuStyle">
        <button class="menu-item" @click="editColumn(columns.find(c => c.id === openedColMenuId))">{{ t('tables.common.edit') }}</button>
        <button class="menu-item danger" @click="deleteColumn(columns.find(c => c.id === openedColMenuId))">{{ t('tables.common.delete') }}</button>
        <!-- <button class="menu-item" @click="addColumn">Добавить столбец</button> -->
      </div>
    </teleport>
    <teleport to="body">
      <div
        v-if="openedColMenuId || openedRowMenuId || showAddMenu"
        class="menu-overlay"
        @click="closeMenus"
      ></div>
    </teleport>
    <!-- Модалка добавления столбца -->
    <div v-if="showAddColModal" class="modal-backdrop">
      <div class="modal add-col-modal">
        <h4>{{ t('tables.common.addColumn') }}</h4>
        <label>{{ t('tables.common.name') }}</label>
        <input v-model="newColName" class="notion-input" :placeholder="t('tables.common.columnName')" />
        <label>{{ t('tables.common.type') }}</label>
        <select v-model="newColType" class="notion-input">
          <option value="text">{{ t('tables.common.typeText') }}</option>
          <option value="number">{{ t('tables.common.typeNumber') }}</option>
          <option value="multiselect">{{ t('tables.common.typeMultiselect') }}</option>
          <option value="multiselect-relation">{{ t('tables.common.typeMultiselectRelation') }}</option>
          <option value="relation">{{ t('tables.common.typeRelation') }}</option>
          <option value="lookup">Lookup</option>
        </select>
        <div v-if="newColType === 'relation' || newColType === 'lookup' || newColType === 'multiselect-relation'">
          <label>{{ t('tables.common.relatedTable') }}</label>
          <select v-model="relatedTableId" class="notion-input">
            <option v-for="tbl in allTables" :key="tbl.id" :value="tbl.id">{{ tbl.name }}</option>
          </select>
          <label>{{ t('tables.common.relatedColumn') }}</label>
          <select v-model="relatedColumnId" class="notion-input">
            <option v-for="col in relatedTableColumns" :key="col.id" :value="col.id">{{ col.name }}</option>
          </select>
        </div>
        <div v-if="newColType === 'multiselect'">
          <label>{{ t('tables.common.multiselectOptions') }}</label>
          <input v-model="multiOptionsInput" class="notion-input" :placeholder="t('tables.common.multiselectOptionsPlaceholder')" />
        </div>
        <label>{{ t('tables.common.placeholder') }}</label>
        <input v-model="newColPlaceholder" class="notion-input" :placeholder="t('tables.common.placeholderAuto')" />
        <label>{{ t('tables.common.ragPurpose') }}</label>
        <select v-model="newColPurpose" class="notion-input">
          <option value="">{{ t('tables.common.noPurpose') }}</option>
          <option value="question">{{ t('tables.common.purposeQuestion') }}</option>
          <option value="answer">{{ t('tables.common.purposeAnswer') }}</option>
          <option value="product">{{ t('tables.common.purposeProduct') }}</option>
          <option value="userTags">{{ t('tables.common.purposeUserTags') }}</option>
          <option value="context">{{ t('tables.common.purposeContext') }}</option>
          <option value="priority">{{ t('tables.common.purposePriority') }}</option>
          <option value="date">{{ t('tables.common.purposeDate') }}</option>
        </select>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary btn-sm" @click="handleAddColumn">{{ t('tables.common.add') }}</button>
          <button type="button" class="btn btn-outline btn-sm" @click="closeAddColModal">{{ t('tables.common.cancel') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, shallowRef, onMounted, computed, watch, onUnmounted, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import tablesService from '../../services/tablesService';
import TableCell from './TableCell.vue';
import {
  RELATED_COLUMN_TYPES,
  ROW_RELATION_TYPES,
  labelsKey,
  buildRelatedLabels,
  cellDisplayText
} from './tableCellDisplay';
import { useAuthContext } from '@/composables/useAuth';
import { usePermissions } from '@/composables/usePermissions';
import axios from 'axios';
import { getClientTagsTableMeta, findClientTagsTableInList } from '../../utils/clientTagsTable';

// Импортируем компоненты Element Plus
import { ElSelect, ElOption } from 'element-plus';
import websocketService from '../../services/websocketService';
import cacheService from '../../services/cacheService';
import { useTagsWebSocket } from '../../composables/useTagsWebSocket';
let unsubscribeFromTableUpdate = null;
let unsubscribeFromTagsUpdate = null;

const { canEditData, isEditor } = usePermissions();
const { t } = useI18n();
const rebuilding = ref(false);
const rebuildStatus = ref(null);

const props = defineProps({ tableId: Number });
const columns = ref([]);
const rows = ref([]);
const clearApplicationData = () => {
  rows.value = [];
  columns.value = [];
  cellValues.value = [];
};
const refreshApplicationData = () => { fetchTable(); };
// Тысячи значений: без глубокой реактивности, ячейки берут своё значение из индекса.
const cellValues = shallowRef([]);
const cellIndex = computed(() => {
  const map = new Map();
  for (const c of cellValues.value) map.set(c.row_id + ':' + c.column_id, c);
  return map;
});
const colById = computed(() => new Map(columns.value.map(col => [col.id, col])));
const tableMeta = ref(null);
const loading = ref(false);
// Подписи строк связанных таблиц (labelsKey → Map) и связи строк этой таблицы (rowId → relations).
const relatedLabels = shallowRef(new Map());
const rowRelations = shallowRef(new Map());

const idFallback = (id) => t('tables.common.idFallback', { id });

// Текст всех ячеек для просмотра; тяжёлый TableCell монтируется только в панели редактирования.
const cellTexts = computed(() => {
  const texts = new Map();
  const index = cellIndex.value;
  const ctx = { relatedLabels: relatedLabels.value, relations: undefined, idFallback };
  for (const row of rows.value) {
    ctx.relations = rowRelations.value.get(row.id);
    for (const col of columns.value) {
      const key = row.id + ':' + col.id;
      texts.set(key, cellDisplayText(col, index.get(key) ?? null, ctx));
    }
  }
  return texts;
});

// Фильтры
const filteredRows = ref([]);

// Виртуальная таблица
const tableRef = ref(null);
const tableWrapperRef = ref(null);
const SELECT_KEY = '__select';
const ACTIONS_KEY = '__actions';
const ESTIMATED_ROW_HEIGHT = 44;
const HEADER_HEIGHT = 44;
const DEFAULT_COL_WIDTH = 180;
const MIN_COL_WIDTH = 80;
const MAX_COL_WIDTH = 800;

// Ширина столбцов: перетаскивание в шапке, сохраняется в браузере для каждой таблицы.
const colWidths = ref({});
const widthEpoch = ref(0);
const colWidthsStorageKey = () => `user-table-col-widths:${props.tableId}`;
function loadColWidths() {
  try {
    const saved = JSON.parse(localStorage.getItem(colWidthsStorageKey()) || '{}');
    colWidths.value = saved && typeof saved === 'object' ? saved : {};
  } catch {
    colWidths.value = {};
  }
}
function colWidth(colId) {
  return colWidths.value[colId] || DEFAULT_COL_WIDTH;
}
let colResize = null;
let colResizeRaf = 0;
function startColResize(colId, event) {
  colResize = { colId, startX: event.clientX, startWidth: colWidth(colId), x: event.clientX };
  document.body.style.cursor = 'col-resize';
  window.addEventListener('pointermove', onColResizeMove);
  window.addEventListener('pointerup', endColResize);
}
function onColResizeMove(event) {
  if (!colResize) return;
  colResize.x = event.clientX;
  if (colResizeRaf) return;
  colResizeRaf = requestAnimationFrame(() => {
    colResizeRaf = 0;
    if (!colResize) return;
    const width = Math.round(Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, colResize.startWidth + colResize.x - colResize.startX)));
    colWidths.value = { ...colWidths.value, [colResize.colId]: width };
  });
}
function endColResize() {
  window.removeEventListener('pointermove', onColResizeMove);
  window.removeEventListener('pointerup', endColResize);
  document.body.style.cursor = '';
  if (!colResize) return;
  colResize = null;
  try {
    localStorage.setItem(colWidthsStorageKey(), JSON.stringify(colWidths.value));
  } catch {}
  // Перенос текста изменился — строки нужно перемерить.
  widthEpoch.value += 1;
}
watch(() => props.tableId, loadColWidths, { immediate: true });

const v2Columns = computed(() => [
  { key: SELECT_KEY, width: 48, fixed: 'left', align: 'center' },
  ...columns.value.map(col => ({
    key: `col_${col.id}`,
    colId: col.id,
    colType: col.type,
    title: col.name,
    width: colWidth(col.id)
  })),
  { key: ACTIONS_KEY, width: 48, fixed: 'right', align: 'center' }
]);

// el-table-v2 меряет высоту строки только при монтировании: при смене содержимого
// строка получает новый ключ и перемонтируется. Неизменённые строки ключ сохраняют.
const rowKeys = shallowRef(new Map());
let rowSignatures = new Map();
watch([cellTexts, widthEpoch], () => {
  const texts = cellTexts.value;
  const nextSignatures = new Map();
  const nextKeys = new Map();
  for (const row of rows.value) {
    let sig = String(widthEpoch.value);
    for (const col of columns.value) {
      sig += '\u0001' + col.id + '\u0002' + texts.get(row.id + ':' + col.id);
    }
    const prev = rowSignatures.get(row.id);
    const ver = !prev ? 0 : (prev.sig === sig ? prev.ver : prev.ver + 1);
    nextSignatures.set(row.id, { sig, ver });
    nextKeys.set(row.id, `${row.id}:${ver}`);
  }
  rowSignatures = nextSignatures;
  rowKeys.value = nextKeys;
}, { immediate: true });

const v2Data = computed(() =>
  filteredRows.value.map(row => ({ id: row.id, _k: rowKeys.value.get(row.id) || String(row.id) }))
);

// Выделение строк
const selectedRowIds = ref([]);
const selectedSet = computed(() => new Set(selectedRowIds.value));
const selectedRows = computed(() => rows.value.filter(row => selectedSet.value.has(row.id)));
const allRowsSelected = computed(() =>
  filteredRows.value.length > 0 && filteredRows.value.every(row => selectedSet.value.has(row.id))
);
const someRowsSelected = computed(() => selectedRowIds.value.length > 0 && !allRowsSelected.value);
function toggleRowSelected(rowId, checked) {
  if (checked) {
    if (!selectedSet.value.has(rowId)) selectedRowIds.value = [...selectedRowIds.value, rowId];
  } else {
    selectedRowIds.value = selectedRowIds.value.filter(id => id !== rowId);
  }
}
function toggleSelectAll(checked) {
  selectedRowIds.value = checked ? filteredRows.value.map(row => row.id) : [];
}
async function deleteSelectedRows() {
  if (!selectedRows.value.length) return;
  if (!confirm(t('tables.common.confirmDeleteRows', { count: selectedRows.value.length }))) return;
  for (const row of selectedRows.value) {
    await tablesService.deleteRow(row.id);
  }
  selectedRowIds.value = [];
  await fetchTable();
}

// Панель редактирования ячейки: живёт вне виртуальной таблицы и не уходит за край экрана.
const editingCell = ref(null);
const editorPanelRef = ref(null);
const editorStyle = ref({});
const editingColumn = computed(() => (editingCell.value ? colById.value.get(editingCell.value.colId) : null));
const EDITOR_MIN_WIDTH = 320;
let editorAnchorRect = null;
let editorRaf = 0;
let editorResizeObserver = null;

function isEditingCell(rowId, colId) {
  return editingCell.value?.rowId === rowId && editingCell.value?.colId === colId;
}
function openCellEditor(rowId, colId) {
  if (!canEditData.value) return;
  const col = colById.value.get(colId);
  if (!col || col.type === 'lookup') return;
  if (isEditingCell(rowId, colId)) return;
  closeMenus();
  editorAnchorRect = null;
  // Не visibility:hidden — скрытое поле не получит фокус при монтировании.
  editorStyle.value = { opacity: 0, left: '0px', top: '0px' };
  editingCell.value = { rowId, colId };
}
function closeCellEditor() {
  editingCell.value = null;
}
function onEditorUpdate(value) {
  if (!editingCell.value) return;
  saveCellValue(editingCell.value.rowId, editingCell.value.colId, value);
}
function positionEditor() {
  editorRaf = 0;
  const panel = editorPanelRef.value;
  const target = editingCell.value;
  if (!panel || !target) return;
  const anchor = tableWrapperRef.value?.querySelector(`[data-cell="${target.rowId}:${target.colId}"]`);
  if (anchor) editorAnchorRect = anchor.getBoundingClientRect();
  if (!editorAnchorRect) return;
  const pad = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(editorAnchorRect.width, EDITOR_MIN_WIDTH), vw - pad * 2);
  const height = panel.offsetHeight;
  // Границы — видимая часть тела таблицы; если панель туда не влезает — весь экран.
  let minLeft = pad;
  let maxRight = vw - pad;
  let minTop = pad;
  let maxBottom = vh - pad;
  const wrap = tableWrapperRef.value?.getBoundingClientRect();
  if (wrap) {
    const bodyTop = Math.max(minTop, wrap.top + HEADER_HEIGHT);
    const bodyBottom = Math.min(maxBottom, wrap.bottom);
    if (bodyBottom - bodyTop >= height) {
      minTop = bodyTop;
      maxBottom = bodyBottom;
    }
    const bodyLeft = Math.max(minLeft, wrap.left);
    const bodyRight = Math.min(maxRight, wrap.right);
    if (bodyRight - bodyLeft >= width) {
      minLeft = bodyLeft;
      maxRight = bodyRight;
    }
  }
  const left = Math.min(Math.max(minLeft, editorAnchorRect.left), maxRight - width);
  const top = Math.min(Math.max(minTop, editorAnchorRect.top), Math.max(minTop, maxBottom - height));
  editorStyle.value = { left: `${left}px`, top: `${top}px`, width: `${width}px` };
}
function scheduleEditorPosition() {
  if (editingCell.value && !editorRaf) editorRaf = requestAnimationFrame(positionEditor);
}
watch(editingCell, async (target) => {
  editorResizeObserver?.disconnect();
  editorResizeObserver = null;
  if (!target) return;
  await nextTick();
  const panel = editorPanelRef.value;
  if (panel && typeof ResizeObserver !== 'undefined') {
    editorResizeObserver = new ResizeObserver(scheduleEditorPosition);
    editorResizeObserver.observe(panel);
  }
  positionEditor();
});

// Для модалки добавления столбца
const showAddColModal = ref(false);
const newColName = ref('');
const newColType = ref('text');
const tags = ref([]);
const selectedTagIds = ref([]);
const allTables = ref([]);
const relatedTableId = ref(null);
const relatedColumnId = ref(null);
const relatedTableColumns = ref([]);
const newColPlaceholder = ref('');
const multiOptionsInput = ref('');
const newColPurpose = ref('');

// Новые фильтры по relation/multiselect/lookup
const relationFilters = ref({});
const relationFilterDefs = ref([]);

watch(newColType, async (val) => {
  if (val === 'relation' || val === 'lookup' || val === 'multiselect-relation') {
    const tables = await tablesService.getTables(
      isEditor.value ? { scope: 'all' } : { mine: true }
    );
    allTables.value = tables;
    relatedTableId.value = tables[0]?.id || null;
  }
});
watch(relatedTableId, async (val) => {
  if (val) {
    const table = await tablesService.getTable(val);
    relatedTableColumns.value = table.columns;
    relatedColumnId.value = table.columns[0]?.id || null;
  }
});
watch(newColName, async (val) => {
  // Получить плейсхолдер с бэка
  if (!val) { newColPlaceholder.value = ''; return; }
  try {
    // Имитация генерации плейсхолдера (можно заменить на API)
    newColPlaceholder.value = val.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
  } catch { newColPlaceholder.value = ''; }
});

// Автоматизация для столбца тегов клиентов
watch([newColType, selectedTagIds], async ([type, tagIds]) => {
  if ((type === 'relation' || type === 'multiselect') && tagIds.length > 0) {
    const tagsMeta = getClientTagsTableMeta();
    let tagsTable = findClientTagsTableInList(await tablesService.getTables({ mine: true }));
    if (!tagsTable) {
      for (const name of [tagsMeta.name].filter(Boolean)) {
        tagsTable = findClientTagsTableInList(await tablesService.lookupTablesByName(name));
        if (tagsTable) break;
      }
    }
    if (!tagsTable) {
      tagsTable = await tablesService.createTable({
        name: tagsMeta.name,
        description: tagsMeta.description,
        isRagSourceId: 2
      });
    }
    relatedTableId.value = tagsTable.id;
    const tagTable = await tablesService.getTable(tagsTable.id);
    relatedTableColumns.value = tagTable.columns;
    relatedColumnId.value = tagTable.columns[0]?.id || null;
  }
});

// Меню столбца
const openedColMenuId = ref(null);
const openedRowMenuId = ref(null);
const colMenuStyle = ref('');
const rowMenuStyle = ref('');

// Меню добавления
const showAddMenu = ref(false);
const addMenuStyle = ref('');

function closeAddColModal() {
  showAddColModal.value = false;
  newColName.value = '';
  newColType.value = 'text';
  selectedTagIds.value = [];
  newColPlaceholder.value = '';
  multiOptionsInput.value = '';
  newColPurpose.value = '';
}

async function handleAddColumn() {
  if (!newColName.value) return;
  const data = { name: newColName.value, type: newColType.value };
  const options = {};
  if (newColType.value === 'tags') {
    data.tagIds = selectedTagIds.value;
    options.tagIds = selectedTagIds.value;
  }
  if (newColType.value === 'multiselect') {
    options.options = multiOptionsInput.value.split(',').map(s => s.trim()).filter(Boolean);
  }
  if (newColType.value === 'multiselect-relation') {
    options.relatedTableId = relatedTableId.value;
    options.relatedColumnId = relatedColumnId.value;
  }
  if (newColType.value === 'relation' || newColType.value === 'lookup') {
    options.relatedTableId = relatedTableId.value;
    options.relatedColumnId = relatedColumnId.value;
  }
  if (newColPurpose.value) {
    options.purpose = newColPurpose.value;
  }
  if (Object.keys(options).length > 0) {
    data.options = options;
  }
  if (newColPlaceholder.value) {
    data.placeholder = newColPlaceholder.value;
  }
  await tablesService.addColumn(props.tableId, data);
  closeAddColModal();
  await fetchTable();
  await updateRelationFilterDefs(); // Явно обновляем фильтры
  window.dispatchEvent(new Event('placeholders-updated'));
}

async function deleteColumn(col) {
  // Можно добавить подтверждение
  if (!confirm(t('tables.common.confirmDeleteColumn', { name: col.name }))) return;
  await tablesService.deleteColumn(col.id);
  await fetchTable();
  await updateRelationFilterDefs(); // Явно обновляем фильтры
  window.dispatchEvent(new Event('placeholders-updated'));
}

// Удаляю все переменные, функции и UI, связанные с tags, tagOptions, selectedTags, loadTags, updateFilterOptions с tags, и т.д.

function parseIfArray(val) {
  if (typeof val === 'string') {
    // Попытка распарсить как JSON-массив
    try {
      const arr = JSON.parse(val);
      if (Array.isArray(arr)) return arr.map(String);
    } catch {}
    // Попытка распарсить как строку-объект вида {"49","47"}
    if (/^\{.*\}$/.test(val)) {
      return val.replace(/[{}\s]/g, '').split(',').map(s => s.replace(/"/g, ''));
    }
    // Если просто строка с числом/id
    if (val.trim().length > 0) return [val.trim()];
    return [];
  }
  if (Array.isArray(val)) return val.map(String);
  if (val && typeof val === 'number') return [String(val)];
  return [];
}
// Загрузка данных с фильтрацией
async function fetchFilteredRows() {
  const params = new URLSearchParams();
  for (const def of relationFilterDefs.value) {
    const val = relationFilters.value[def.filterKey];
    if (val && (Array.isArray(val) ? val.length : true)) {
      params.append(def.filterKey, Array.isArray(val) ? val.join(',') : val);
    }
  }
      // console.log('fetchFilteredRows params:', params.toString()); // Для отладки
  const data = await tablesService.getFilteredRows(props.tableId, params);
  // Локальная фильтрация по multiselect-relation (если backend не фильтрует)
  filteredRows.value = data.filter(row => {
    let ok = true;
    for (const def of relationFilterDefs.value) {
      const filterVal = relationFilters.value[def.filterKey];
      if (!filterVal || (Array.isArray(filterVal) && !filterVal.length)) continue;
      const cell = cellIndex.value.get(row.id + ':' + def.col.id);
      const filterArr = Array.isArray(filterVal) ? filterVal : [filterVal];
      if (def.valueKind === 'text') {
        const raw = cell ? String(cell.value ?? '').trim() : '';
        const hit = filterArr.some((val) => (val === '__empty__' ? !raw : raw === String(val)));
        if (!hit) {
          ok = false;
          break;
        }
        continue;
      }
      const cellArr = parseIfArray(cell ? cell.value : []);
      if (!filterArr.some(val => cellArr.includes(val))) {
        ok = false;
        break;
      }
    }
    return ok;
  });
}

// Основная загрузка таблицы; silent — фоновое обновление без индикатора загрузки.
// Вызывается и как .then(fetchTable) — аргументом тогда приходит ответ API.
async function fetchTable(options) {
  const silent = options?.silent === true;
  if (!silent) loading.value = true;
  try {
    await loadTable();
  } finally {
    if (!silent) loading.value = false;
  }
}

async function getRelatedTable(tableId) {
  const cached = cacheService.getTableData(tableId);
  if (cached) return cached;
  try {
    const data = await tablesService.getTable(tableId);
    cacheService.setTableData(tableId, 'default', data);
    return data;
  } catch {
    return null;
  }
}

async function fetchRelatedLabels(cols) {
  const targets = new Map();
  for (const col of cols) {
    if (!RELATED_COLUMN_TYPES.has(col.type) || !col.options?.relatedTableId) continue;
    const { relatedTableId, relatedColumnId } = col.options;
    targets.set(labelsKey(relatedTableId, relatedColumnId), { tableId: relatedTableId, columnId: relatedColumnId });
  }
  const tableIds = [...new Set([...targets.values()].map(target => String(target.tableId)))];
  const tables = new Map(await Promise.all(tableIds.map(async id => [id, await getRelatedTable(id)])));
  const labels = new Map();
  for (const [key, { tableId, columnId }] of targets) {
    labels.set(key, buildRelatedLabels(tables.get(String(tableId)), columnId, idFallback));
  }
  return labels;
}

async function fetchRowRelationsFor(rowId, relationCols) {
  let relations = [];
  try {
    const res = await fetch(`/api/tables/${props.tableId}/row/${rowId}/relations`);
    if (res.ok) relations = await res.json();
  } catch {}
  if (!Array.isArray(relations)) relations = [];
  // Кэш читает TableCell в панели редактирования.
  for (const col of relationCols) cacheService.setRelationsData(rowId, col.id, relations);
  return relations;
}

async function fetchRowRelations(cols, rowList) {
  const relationCols = cols.filter(col => ROW_RELATION_TYPES.has(col.type));
  const result = new Map();
  if (!relationCols.length) return result;
  await Promise.all(rowList.map(async (row) => {
    result.set(row.id, await fetchRowRelationsFor(row.id, relationCols));
  }));
  return result;
}

async function refreshRowRelations(rowId) {
  const relationCols = columns.value.filter(col => ROW_RELATION_TYPES.has(col.type));
  if (!relationCols.length) return;
  const relations = await fetchRowRelationsFor(rowId, relationCols);
  const next = new Map(rowRelations.value);
  next.set(rowId, relations);
  rowRelations.value = next;
}

let loadSeq = 0;
async function loadTable() {
  const seq = ++loadSeq;
  const data = await tablesService.getTable(props.tableId);
  const [labels, relations] = await Promise.all([
    fetchRelatedLabels(data.columns),
    fetchRowRelations(data.columns, data.rows)
  ]);
  if (seq !== loadSeq) return;
  columns.value = data.columns;
  rows.value = data.rows;
  cellValues.value = data.cellValues;
  relatedLabels.value = labels;
  rowRelations.value = relations;
  tableMeta.value = { name: data.name, description: data.description };
  const target = editingCell.value;
  if (target && (!colById.value.has(target.colId) || !data.rows.some(row => row.id === target.rowId))) {
    closeCellEditor();
  }

  await Promise.all([
    updateRelationFilterDefs(),
    fetchFilteredRows()
  ]);
}

async function updateRelationFilterDefs() {
  const defs = [];
  const relatedTableMap = new Map();
  
  // Сначала собираем все уникальные relatedTableId и создаем промисы для параллельной загрузки
  for (const col of columns.value) {
    if (col.type === 'multiselect-relation' && col.options && col.options.relatedTableId && col.options.relatedColumnId) {
      const tableId = col.options.relatedTableId;
      if (!relatedTableMap.has(tableId)) {
        // Проверяем кэш
        const cached = cacheService.getTableData(tableId);
        if (cached) {
          // console.log(`[updateRelationFilterDefs] Используем кэшированные данные таблицы ${tableId}`);
          relatedTableMap.set(tableId, Promise.resolve(cached));
        } else {
          relatedTableMap.set(tableId, tablesService.getTable(tableId));
        }
      }
    }
  }
  
  // Загружаем все связанные таблицы параллельно
  const relatedTables = await Promise.all(Array.from(relatedTableMap.values()));
  
  // Создаем Map для быстрого доступа к загруженным таблицам
  const tableMap = new Map();
  let tableIndex = 0;
  for (const tableId of relatedTableMap.keys()) {
    const tableData = relatedTables[tableIndex++];
    tableMap.set(tableId, tableData);
    
    // Сохраняем в кэш, если это новые данные
    if (!cacheService.getTableData(tableId)) {
      cacheService.setTableData(tableId, 'default', tableData);
    }
  }

  // Теперь формируем опции фильтров
  for (const col of columns.value) {
    if (col.type === 'multiselect-relation' && col.options && col.options.relatedTableId && col.options.relatedColumnId) {
      // Собираем все уникальные id из этого столбца по всем строкам
      const idsSet = new Set();
      for (const row of rows.value) {
        const cell = cellIndex.value.get(row.id + ':' + col.id);
        const arr = parseIfArray(cell ? cell.value : []);
        arr.forEach(val => idsSet.add(val));
      }
      
      // Получаем значения из связанной таблицы (уже загружена)
      const relTable = tableMap.get(col.options.relatedTableId);
      const opts = Array.from(idsSet).map(id => {
        const relRow = relTable.rows.find(r => String(r.id) === String(id));
        const cell = relTable.cellValues.find(c => c.row_id === (relRow ? relRow.id : id) && c.column_id === col.options.relatedColumnId);
        return { id, display: cell ? cell.value : t('tables.common.idFallback', { id }) };
      });
      defs.push({
        col,
        filterKey: `multiselect-relation_${col.id}`,
        isMulti: true,
        options: opts
      });
    }
  }

  const TEXT_FILTER_PURPOSES = new Set(['userTags', 'audienceTags', 'serviceMode']);
  for (const col of columns.value) {
    const purpose = col.options?.purpose;
    if (!TEXT_FILTER_PURPOSES.has(purpose)) continue;
    if (col.type === 'multiselect-relation' || col.type === 'relation') continue;
    const values = new Set();
    let hasEmpty = false;
    for (const row of rows.value) {
      const cell = cellIndex.value.get(row.id + ':' + col.id);
      const raw = cell ? String(cell.value ?? '').trim() : '';
      if (!raw) hasEmpty = true;
      else values.add(raw);
    }
    const opts = Array.from(values).sort().map((id) => ({ id, display: id }));
    if (hasEmpty) {
      opts.unshift({ id: '__empty__', display: t('tables.common.filterEmpty') });
    }
    if (!opts.length) continue;
    defs.push({
      col,
      filterKey: `text_${col.id}`,
      isMulti: true,
      valueKind: 'text',
      options: opts
    });
  }
  // console.log('relationFilterDefs:', defs); // Для отладки
  relationFilterDefs.value = defs;
}

// Сброс фильтров
function resetFilters() {
  // selectedProduct.value = '';
  relationFilters.value = {};
  fetchFilteredRows();
}

watch([relationFilters], () => {
  tableRef.value?.scrollToTop(0);
  fetchFilteredRows();
}, { deep: true });

let silentReloadTimer = null;
function scheduleSilentReload() {
  if (silentReloadTimer) clearTimeout(silentReloadTimer);
  silentReloadTimer = setTimeout(() => {
    silentReloadTimer = null;
    cacheService.clearTableCache(props.tableId);
    fetchTable({ silent: true });
  }, 300);
}

onMounted(() => {
  window.addEventListener('clear-application-data', clearApplicationData);
  window.addEventListener('refresh-application-data', refreshApplicationData);
  fetchTable();
  window.addEventListener('resize', scheduleEditorPosition);
  window.addEventListener('scroll', scheduleEditorPosition, true);
  // Подписка на WebSocket обновления таблицы
  unsubscribeFromTableUpdate = websocketService.onTableUpdate(props.tableId, scheduleSilentReload);
  
  // Подписка на WebSocket обновления тегов: названия и связи могли измениться.
  const { onTagsUpdate } = useTagsWebSocket();
  unsubscribeFromTagsUpdate = onTagsUpdate(() => {
    for (const col of columns.value) {
      if (col.options?.relatedTableId) cacheService.clearTableCache(col.options.relatedTableId);
    }
    scheduleSilentReload();
  });
});

onUnmounted(() => {
  window.removeEventListener('clear-application-data', clearApplicationData);
  window.removeEventListener('refresh-application-data', refreshApplicationData);
  if (unsubscribeFromTableUpdate) {
    unsubscribeFromTableUpdate();
  }
  if (unsubscribeFromTagsUpdate) {
    unsubscribeFromTagsUpdate();
  }
  if (silentReloadTimer) clearTimeout(silentReloadTimer);
  window.removeEventListener('resize', scheduleEditorPosition);
  window.removeEventListener('scroll', scheduleEditorPosition, true);
  if (editorRaf) cancelAnimationFrame(editorRaf);
  editorResizeObserver?.disconnect();
  endColResize();
});

// Сохранение ячейки: локальное обновление без полной перезагрузки,
// изменения других пользователей приходят через table-updated.
async function saveCellValue(rowId, colId, value) {
  await tablesService.saveCell({ row_id: rowId, column_id: colId, value });
  const next = cellValues.value.slice();
  const index = next.findIndex(c => c.row_id === rowId && c.column_id === colId);
  if (index >= 0) next[index] = { ...next[index], value };
  else next.push({ row_id: rowId, column_id: colId, value });
  cellValues.value = next;
  const col = colById.value.get(colId);
  if (col && ROW_RELATION_TYPES.has(col.type)) await refreshRowRelations(rowId);
}

// Для редактирования названия столбца
const editingCol = ref(null);
const colEditValue = ref('');
function editColumn(col) {
  editingCol.value = col;
  colEditValue.value = col.name;
}
function saveColEdit(col) {
  tablesService.updateColumn(col.id, { name: colEditValue.value }).then(fetchTable);
  editingCol.value = null;
}
function cancelColEdit() {
  editingCol.value = null;
}

// Добавление/удаление
function addColumn() {
  showAddColModal.value = true;
}
function addRow() {
  tablesService.addRow(props.tableId).then(fetchTable);
}
function addRowAfter(row) {
  tablesService.addRow(props.tableId, row.id).then(fetchTable);
}
function openColMenu(col, event) {
  openedColMenuId.value = col.id;
  openedRowMenuId.value = null;
  showAddMenu.value = false;
  setMenuPosition(event, colMenuStyle, { minWidth: 160, minHeight: 80 });
}
const openedRow = computed(() =>
  openedRowMenuId.value == null ? null : rows.value.find(r => r.id === openedRowMenuId.value) || null
);
function openRowMenu(rowId, event) {
  openedRowMenuId.value = rowId;
  openedColMenuId.value = null;
  showAddMenu.value = false;
  setMenuPosition(event, rowMenuStyle, { minWidth: 200, minHeight: 160 });
}
function closeMenus() {
  openedColMenuId.value = null;
  openedRowMenuId.value = null;
  showAddMenu.value = false;
}

function openAddMenu(event) {
  showAddMenu.value = true;
  openedColMenuId.value = null;
  openedRowMenuId.value = null;
  setMenuPosition(event, addMenuStyle, { minWidth: 200, minHeight: 88 });
}
function setMenuPosition(event, styleRef, { minWidth = 200, minHeight = 96 } = {}) {
  // Кнопка или ближайший button (клик мог попасть в SVG внутри)
  const anchor =
    (event.currentTarget instanceof Element && event.currentTarget)
    || (event.target instanceof Element && event.target.closest('button'))
    || event.target;
  const rect = anchor.getBoundingClientRect();
  const pad = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(minWidth, vw - pad * 2);

  // У правого края — открываем влево от якоря
  let left = rect.left;
  if (left + width > vw - pad) {
    left = rect.right - width;
  }
  left = Math.min(Math.max(pad, left), vw - width - pad);

  let top = rect.bottom + 4;
  if (top + minHeight > vh - pad) {
    top = Math.max(pad, rect.top - minHeight - 4);
  }

  styleRef.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    minWidth: `${width}px`,
    maxWidth: `calc(100vw - ${pad * 2}px)`,
    zIndex: 3000,
  };
}

async function deleteRow(row) {
  // Можно добавить подтверждение
  if (!confirm(t('tables.common.confirmDeleteRowWithId', { id: row.id }))) return;
  await tablesService.deleteRow(row.id);
  await fetchTable();
}

async function saveRowsOrder() {
  // Сохраняем новый порядок строк на сервере
  const orderArr = rows.value.map((row, idx) => ({ rowId: row.id, order: idx + 1 }));
  await tablesService.updateRowsOrder(props.tableId, orderArr);
}

function moveRowUp(row) {
  const idx = rows.value.findIndex(r => r.id === row.id);
  if (idx > 0) {
    const temp = rows.value[idx - 1];
    rows.value[idx - 1] = rows.value[idx];
    rows.value[idx] = temp;
    saveRowsOrder();
    fetchTable();
  }
}
function moveRowDown(row) {
  const idx = rows.value.findIndex(r => r.id === row.id);
  if (idx < rows.value.length - 1) {
    const temp = rows.value[idx + 1];
    rows.value[idx + 1] = rows.value[idx];
    rows.value[idx] = temp;
    saveRowsOrder();
    fetchTable();
  }
}

async function rebuildIndex() {
  rebuilding.value = true;
  rebuildStatus.value = null;
  try {
    const result = await tablesService.rebuildIndex(props.tableId);
    rebuildStatus.value = { success: true, message: t('tables.common.indexRebuildSuccess', { count: result.count || 0 }) };
    await fetchTable();
  } catch (e) {
    let msg = t('tables.common.indexRebuildError');
    if (e?.response?.data?.error) msg += `: ${e.response.data.error}`;
    rebuildStatus.value = { success: false, message: msg };
  } finally {
    rebuilding.value = false;
  }
}
</script>

<style scoped>
.user-table-header {
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  max-width: 100%;
  box-sizing: border-box;
}
.user-table-header h2 {
  font-size: 2rem;
  font-weight: 700;
  margin: 0 0 4px 0;
  letter-spacing: 0.5px;
}
.table-desc {
  color: var(--theme-text-muted);
  font-size: 1.08rem;
  margin-bottom: 6px;
}
.table-header-actions {
  margin: var(--spacing-xs) 0 var(--spacing-md);
  max-width: 100%;
}
.table-header-actions .selection-hint {
  color: var(--theme-text-muted);
  font-size: var(--font-size-sm, 0.9rem);
  align-self: center;
}
.relation-filter-select {
  min-width: 180px;
  max-width: 100%;
}
.rebuild-status {
  margin-top: 6px;
  font-size: 1rem;
  font-weight: 500;
}
.rebuild-status.success { color: var(--color-primary); }
.rebuild-status.error { color: var(--color-danger); }

.table-filters-el {
  display: flex;
  gap: var(--spacing-md);
  align-items: center;
  margin: 18px auto 0 auto;
  max-width: 100%;
  width: 100%;
  padding: 0 var(--spacing-lg);
  box-sizing: border-box;
  flex-wrap: wrap;
}

.notion-table-wrapper {
  margin: 0 auto;
  max-width: 100%;
  width: 100%;
  /* el-auto-resizer берёт размер от контейнера */
  height: max(360px, calc(100vh - 280px));
  border: 1px solid var(--theme-border, #e5e7eb);
  border-radius: var(--radius-md, 4px);
  box-sizing: border-box;
}

.notion-table-wrapper :deep(.el-table-v2__header-cell) {
  background: #f3f4f6;
  font-weight: 600;
  position: relative;
  border-right: 1px solid var(--theme-border, #e5e7eb);
}

.notion-table-wrapper :deep(.el-table-v2__row-cell) {
  border-right: 1px solid var(--theme-border, #e5e7eb);
  align-items: flex-start;
}

.v2-header-cell {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
}

.v2-header-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.v2-header-input {
  flex: 1;
  min-width: 0;
}

.v2-header-btn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px 4px;
  color: var(--theme-text-muted);
}

.v2-header-btn:hover {
  color: var(--color-primary);
}

.col-resize-handle {
  position: absolute;
  top: 0;
  right: 0;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 1;
  touch-action: none;
}

.col-resize-handle:hover {
  background: var(--color-primary);
  opacity: 0.35;
}

.v2-select {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  cursor: pointer;
}

.v2-cell {
  width: 100%;
  min-height: 32px;
  padding: 6px 0;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  box-sizing: border-box;
}

.v2-cell.is-editable {
  cursor: pointer;
}

.v2-cell.is-editable:hover {
  background: #f3f4f6;
}

.v2-cell.is-editing {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.v2-cell-plus {
  color: #b6c6e6;
}

.v2-cell.is-editable:hover .v2-cell-plus {
  color: var(--color-primary);
}

.v2-cell-empty {
  color: #bbb;
}

.v2-empty {
  padding: var(--spacing-lg);
  text-align: center;
  color: var(--theme-text-muted);
}

.cell-editor-panel {
  position: fixed;
  z-index: 3000;
  max-height: calc(100vh - 16px);
  overflow: auto;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--theme-surface, #fff);
  border: 2px solid var(--color-primary);
  border-radius: var(--radius-md, 4px);
  box-shadow: var(--shadow-md, 0 4px 16px rgba(0, 0, 0, 0.12));
}

.cell-editor-title {
  font-size: var(--font-size-sm, 0.85rem);
  font-weight: 600;
  color: var(--theme-text-muted);
  margin-bottom: 6px;
}

.notion-input {
  width: 100%;
  padding: 4px 7px;
  border: 1px solid var(--theme-border);
  border-radius: var(--radius-md);
  font-size: 0.98rem;
  background: var(--theme-bg);
  transition: border 0.2s;
}

.notion-input:focus {
  border-color: var(--color-primary);
  outline: none;
}

.add-row,
.add-col {
  background: var(--theme-surface);
  color: var(--theme-text);
  border: 1px solid var(--theme-border);
  border-radius: var(--radius-md);
  padding: 5px 12px;
  font-size: 0.98rem;
  cursor: pointer;
  transition: background 0.18s, border 0.18s;
  margin: 0 2px;
}

.add-row:hover,
.add-col:hover {
  background: var(--color-grey-light);
  border-color: var(--color-grey);
}

.col-menu, .row-menu {
  background: none;
  border: none;
  font-size: 1.1rem;
  cursor: pointer;
  color: var(--theme-text-muted);
  padding: 2px 6px;
  border-radius: 3px;
  transition: background 0.15s;
}

.col-menu:hover, .row-menu:hover {
  background: var(--theme-surface);
  color: var(--color-primary);
}

.context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 160px;
  max-width: calc(100vw - 16px);
  box-sizing: border-box;
  background: var(--theme-surface, #fff);
  border: 1px solid var(--theme-border, #e5e7eb);
  border-radius: var(--radius-md, 4px);
  box-shadow: var(--shadow-md, 0 2px 8px rgba(0, 0, 0, 0.07));
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.menu-item {
  background: none;
  border: none;
  text-align: left;
  padding: 7px 14px;
  font-size: 0.98rem;
  color: var(--theme-text, #222);
  border-radius: 2px;
  cursor: pointer;
  transition: background 0.13s;
  white-space: nowrap;
  width: 100%;
  box-sizing: border-box;
}

.menu-item:hover {
  background: var(--color-grey-light, #f5f7fa);
}

.menu-item.danger {
  color: var(--color-danger, #ef4444);
}

.menu-item.danger:hover {
  background: #fee2e2;
}

.menu-overlay {
  position: fixed;
  inset: 0;
  z-index: 2990;
  background: transparent;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.10);
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-md);
  box-sizing: border-box;
  overflow-x: hidden;
}

.modal {
  background: var(--color-white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  padding: var(--spacing-md);
  min-width: 0;
  width: 100%;
  max-width: min(480px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  box-sizing: border-box;
}

.modal h4 {
  margin: 0 0 6px 0;
  font-size: 1.08rem;
  font-weight: 600;
}

.modal label {
  font-size: 0.98rem;
  color: #374151;
  margin-bottom: 1px;
}

.modal-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.notion-table td:empty::after {
  content: '—';
  color: #b0b0b0;}

.add-col-btn {
  background: none;
  border: none;
  padding: 0;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.18s;
}
.add-col-btn:hover svg circle {
  fill: #e5e7eb;
  stroke: var(--color-primary);
}
.add-col-btn:active svg circle {
  fill: #dbeafe;
}

@media (max-width: 768px) {
  .user-table-header {
    max-width: 100%;
    box-sizing: border-box;
  }

  .table-filters-el {
    padding: var(--spacing-xs) var(--spacing-sm);
    flex-direction: column;
    align-items: stretch;
  }

  .notion-table-wrapper {
    padding: 0;
  }

  .modal {
    padding: var(--block-padding-mobile);
  }

  .modal-actions {
    flex-direction: column;
  }

  .modal-actions button {
    width: 100%;
    height: var(--button-height-mobile);
  }

  .notion-table th,
  .notion-table td {
    padding: 4px 2px;
    font-size: 0.95rem;
  }
}

@media (max-width: 480px) {
  .user-table-header h2 {
    font-size: 1.25rem;
  }

  .modal-backdrop {
    padding: var(--spacing-sm);
    align-items: flex-start;
  }
}
</style>