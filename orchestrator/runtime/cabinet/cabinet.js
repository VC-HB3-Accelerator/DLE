'use strict';

/**
 * In-memory шкаф харнеса (срез C).
 * Полка = компонент; лист = versioned страница (schema / регламент / карточка tool).
 * Черновики задач сюда не кладутся — только принятое (или явный put редактора/теста).
 */

function createCabinet() {
  /** @type {Map<string, { shelfId: string, pageId: string, version: number, kind: string, body: object, updatedAt: string }>} */
  const pages = new Map();

  function key(shelfId, pageId) {
    return `${shelfId}::${pageId}`;
  }

  function put({ shelfId, pageId, kind = 'schema', body, version } = {}) {
    if (!shelfId || !pageId) {
      const err = new Error('cabinet.put: нужны shelfId и pageId');
      err.code = 'CABINET_BAD_ARGS';
      throw err;
    }
    if (body == null || typeof body !== 'object') {
      const err = new Error('cabinet.put: body должен быть объектом');
      err.code = 'CABINET_BAD_BODY';
      throw err;
    }
    const k = key(shelfId, pageId);
    const prev = pages.get(k);
    const nextVersion = version != null
      ? Number(version)
      : (prev ? prev.version + 1 : 1);
    if (!Number.isInteger(nextVersion) || nextVersion < 1) {
      const err = new Error('cabinet.put: version должна быть целым >= 1');
      err.code = 'CABINET_BAD_VERSION';
      throw err;
    }
    if (prev && nextVersion < prev.version) {
      const err = new Error(`cabinet.put: нельзя откатить version ${prev.version} → ${nextVersion}`);
      err.code = 'CABINET_VERSION_REGRESS';
      throw err;
    }
    const row = {
      shelfId: String(shelfId),
      pageId: String(pageId),
      version: nextVersion,
      kind: String(kind),
      body: structuredClone(body),
      updatedAt: new Date().toISOString(),
    };
    pages.set(k, row);
    return structuredClone(row);
  }

  function get(shelfId, pageId) {
    const row = pages.get(key(shelfId, pageId));
    return row ? structuredClone(row) : null;
  }

  function listShelf(shelfId) {
    const out = [];
    for (const row of pages.values()) {
      if (row.shelfId === shelfId) out.push(structuredClone(row));
    }
    return out.sort((a, b) => a.pageId.localeCompare(b.pageId));
  }

  function snapshot() {
    return [...pages.values()]
      .map((r) => structuredClone(r))
      .sort((a, b) => key(a.shelfId, a.pageId).localeCompare(key(b.shelfId, b.pageId)));
  }

  function loadSnapshot(rows) {
    pages.clear();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row?.shelfId || !row?.pageId) continue;
      pages.set(key(row.shelfId, row.pageId), {
        shelfId: String(row.shelfId),
        pageId: String(row.pageId),
        version: Number(row.version) || 1,
        kind: String(row.kind || 'schema'),
        body: structuredClone(row.body || {}),
        updatedAt: row.updatedAt || new Date().toISOString(),
      });
    }
    return snapshot();
  }

  return { put, get, listShelf, snapshot, loadSnapshot };
}

module.exports = { createCabinet };
