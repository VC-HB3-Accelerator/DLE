/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Настройки оркестратора на инстанс: denylist tools ведущего.
 */

'use strict';

const db = require('../db');
const { loadCatalog } = require('./orchToolCatalog');
const { httpError } = require('../utils/publicError');

let cache = null;
let cacheAt = 0;
const CACHE_TTL_MS = 10000;

function invalidateCache() {
  cache = null;
  cacheAt = 0;
}

function knownLeadIds() {
  return new Set(
    (loadCatalog().tools || [])
      .filter((tool) => tool.lead && tool.id)
      .map((tool) => String(tool.id))
  );
}

function normalizeDisabled(raw) {
  const known = knownLeadIds();
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || seen.has(id) || !known.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  out.sort();
  return out;
}

function effectKind(tool) {
  if (tool?.side_effects === true) return 'approve';
  if (tool?.side_effects === 'temp_only') return 'temp';
  return 'read';
}

function toolGroup(id) {
  const name = String(id || '');
  if (name.includes('.')) return name.split('.')[0];
  if (name === 'search_web' || name === 'fetch_url') return 'web';
  return 'core';
}

async function readRow() {
  const { rows } = await db.getQuery()(
    `SELECT disabled_tools, updated_by, updated_at
     FROM orchestrator_instance_settings
     WHERE id = 1`
  );
  if (!rows.length) {
    return { disabled_tools: [], updated_by: null, updated_at: null };
  }
  return {
    disabled_tools: normalizeDisabled(rows[0].disabled_tools),
    updated_by: rows[0].updated_by ?? null,
    updated_at: rows[0].updated_at || null,
  };
}

async function getDisabledTools() {
  if (cache && Date.now() - cacheAt < CACHE_TTL_MS) {
    return cache.disabled_tools;
  }
  try {
    const row = await readRow();
    cache = row;
    cacheAt = Date.now();
    return row.disabled_tools;
  } catch {
    return [];
  }
}

async function isToolEnabled(toolId) {
  const disabled = await getDisabledTools();
  return !disabled.includes(String(toolId || '').trim());
}

async function listToolsForAdmin() {
  const row = await readRow();
  const disabled = new Set(row.disabled_tools);
  const tools = (loadCatalog().tools || [])
    .filter((tool) => tool.lead && tool.parameters && tool.id)
    .map((tool) => ({
      id: tool.id,
      description: tool.description || '',
      group: toolGroup(tool.id),
      effect: effectKind(tool),
      permission: tool.permission || null,
      acl: tool.acl || null,
      enabled: !disabled.has(tool.id),
    }));
  tools.sort((a, b) => {
    if (a.group !== b.group) return a.group.localeCompare(b.group);
    return a.id.localeCompare(b.id);
  });
  return {
    tools,
    disabled_tools: row.disabled_tools,
    updated_by: row.updated_by,
    updated_at: row.updated_at,
  };
}

async function saveDisabledTools(payload = {}, updatedBy = null) {
  let nextDisabled;
  if (Array.isArray(payload.disabled_tools)) {
    nextDisabled = normalizeDisabled(payload.disabled_tools);
  } else if (payload.enabled && typeof payload.enabled === 'object') {
    const known = knownLeadIds();
    nextDisabled = [];
    for (const id of known) {
      if (payload.enabled[id] === false) nextDisabled.push(id);
    }
    nextDisabled.sort();
  } else {
    throw httpError(400, 'Нужен disabled_tools[] или enabled{}', { code: 'VALIDATION' });
  }

  const { rows } = await db.getQuery()(
    `INSERT INTO orchestrator_instance_settings (id, disabled_tools, updated_by, updated_at)
     VALUES (1, $1::jsonb, $2, NOW())
     ON CONFLICT (id) DO UPDATE SET
       disabled_tools = EXCLUDED.disabled_tools,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING disabled_tools, updated_by, updated_at`,
    [JSON.stringify(nextDisabled), updatedBy]
  );

  invalidateCache();
  const saved = {
    disabled_tools: normalizeDisabled(rows[0]?.disabled_tools),
    updated_by: rows[0]?.updated_by ?? null,
    updated_at: rows[0]?.updated_at || null,
  };
  cache = saved;
  cacheAt = Date.now();
  return listToolsForAdmin();
}

module.exports = {
  getDisabledTools,
  isToolEnabled,
  listToolsForAdmin,
  saveDisabledTools,
  invalidateCache,
  effectKind,
  toolGroup,
};
