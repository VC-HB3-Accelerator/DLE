/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Единый каталог сценариев ОС (ТЗ оркестратора §7): вшитые SKILL.md + загруженные редактором.
 * Читают Studio, ведущий и старый поток медиа-агента.
 */

const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const BUNDLED_DIR = path.join(__dirname, '../data/agent-skills');
const USER_DIR = path.join(__dirname, '../uploads/agent-skills');
/** До переезда загрузки лежали здесь: читаем и удаляем, новые не пишем. */
const LEGACY_USER_DIR = path.join(__dirname, '../uploads/media-agent/skills');
const SKILL_ID_RE = /^[\p{L}\d][\p{L}\d-]{0,63}$/u;

const CATEGORIES = [
  { id: 'all', labelKey: 'all' },
  { id: 'content', labelKey: 'content' },
  { id: 'visual', labelKey: 'visual' },
  { id: 'data', labelKey: 'data' },
  { id: 'research', labelKey: 'research' },
  { id: 'productivity', labelKey: 'productivity' },
  { id: 'orchestrator', labelKey: 'orchestrator' },
];

function slugify(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `skill-${crypto.randomUUID().slice(0, 8)}`;
}

function parseFrontmatter(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    return {
      name: '',
      description: '',
      title: '',
      author: '',
      category: 'productivity',
      body: raw.trim(),
      raw,
    };
  }
  const fm = {};
  const lines = m[1].replace(/\r/g, '').split('\n');
  let key = null;
  let acc = '';
  let folding = false;
  const flush = () => {
    if (!key) return;
    fm[key] = acc.trim();
    key = null;
    acc = '';
    folding = false;
  };
  for (const line of lines) {
    if (folding && (/^\s/.test(line) || line === '')) {
      acc += `${acc ? ' ' : ''}${line.trim()}`;
      continue;
    }
    if (folding) flush();
    const i = line.indexOf(':');
    if (i < 0) continue;
    key = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (rest === '>' || rest === '|') {
      folding = true;
      acc = '';
    } else {
      acc = rest.replace(/^['"]|['"]$/g, '');
      folding = false;
      flush();
    }
  }
  flush();
  const name = slugify(fm.name);
  return {
    name,
    description: String(fm.description || '').slice(0, 1024),
    title: String(fm.title || fm.name || name),
    author: String(fm.author || 'Custom'),
    category: String(fm.category || 'productivity').toLowerCase(),
    agents: parseList(fm.agents),
    body: m[2].trim(),
    raw,
  };
}

/** `[a, b]` или `a, b` → ['a', 'b']; пусто — любой агент. */
function parseList(value) {
  return String(value || '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter((item) => /^[\w-]{1,40}$/.test(item))
    .slice(0, 20);
}

function safeId(id) {
  const key = String(id || '').trim();
  return SKILL_ID_RE.test(key) ? key : '';
}

function extractSkillMdFromZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  let offset = 0;
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buf.slice(dataStart, dataStart + compSize);
    const base = name.replace(/\\/g, '/').split('/').pop();
    if (/^skill\.md$/i.test(base || '')) {
      if (method === 0) return data.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(data).toString('utf8');
      const err = new Error('ZIP: нужен STORE или DEFLATE для SKILL.md');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    offset = dataStart + compSize;
  }
  const err = new Error('В архиве нет SKILL.md');
  err.status = 400;
  err.expose = true;
  err.code = 'SKILL_MD_MISSING';
  throw err;
}

function publicSkill(parsed, { id, source, installed }) {
  const initials = String(parsed.title || parsed.name || 'SK')
    .replace(/[^a-zA-Zа-яА-Я0-9]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'SK';
  return {
    id,
    name: parsed.name,
    title: parsed.title || parsed.name,
    author: parsed.author,
    category: parsed.category,
    agents: parsed.agents || [],
    description: parsed.description,
    initials,
    source,
    installed: Boolean(installed),
  };
}

async function readSkillFile(filePath) {
  const text = await fsp.readFile(filePath, 'utf8');
  return parseFrontmatter(text);
}

async function listSkillDirs(root) {
  try {
    const names = await fsp.readdir(root, { withFileTypes: true });
    return names.filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

async function loadFromRoot(root, source) {
  const ids = await listSkillDirs(root);
  const out = [];
  for (const id of ids) {
    const file = path.join(root, id, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = await readSkillFile(file);
      out.push({ id, parsed, file, source });
    } catch {
      /* skip broken */
    }
  }
  return out;
}

async function ensureUserDir() {
  await fsp.mkdir(USER_DIR, { recursive: true });
}

async function loadUserSkills() {
  const current = await loadFromRoot(USER_DIR, 'user');
  const ids = new Set(current.map((s) => s.id));
  const legacy = (await loadFromRoot(LEGACY_USER_DIR, 'user')).filter((s) => !ids.has(s.id));
  return [...current, ...legacy];
}

async function listSkills() {
  const bundled = await loadFromRoot(BUNDLED_DIR, 'marketplace');
  const mine = await loadUserSkills();
  const installedIds = new Set(mine.map((s) => s.parsed.name || s.id));
  return {
    categories: CATEGORIES,
    marketplace: bundled.map((s) => publicSkill(s.parsed, {
      id: s.parsed.name || s.id,
      source: 'marketplace',
      installed: installedIds.has(s.parsed.name || s.id),
    })),
    mine: mine.map((s) => publicSkill(s.parsed, {
      id: s.id,
      source: 'user',
      installed: true,
    })),
  };
}

async function getSkillRecord(id) {
  const key = safeId(id);
  if (!key) return null;
  const file = [USER_DIR, LEGACY_USER_DIR, BUNDLED_DIR]
    .map((root) => path.join(root, key, 'SKILL.md'))
    .find((candidate) => fs.existsSync(candidate));
  if (!file) return null;
  const parsed = await readSkillFile(file);
  return { id: key, parsed, file };
}

async function getSkillPrompt(id) {
  const rec = await getSkillRecord(id);
  if (!rec) return '';
  const p = rec.parsed;
  return `Активный skill «${p.title || p.name}»: ${p.description}\n\n${p.body}`.slice(0, 8000);
}

async function installMarketplace(rawId) {
  const id = safeId(rawId);
  const src = path.join(BUNDLED_DIR, id, 'SKILL.md');
  if (!id || !fs.existsSync(src)) {
    const err = new Error('Skill не найден в маркетплейсе');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  await ensureUserDir();
  const destDir = path.join(USER_DIR, String(id));
  await fsp.mkdir(destDir, { recursive: true });
  await fsp.copyFile(src, path.join(destDir, 'SKILL.md'));
  return getSkillRecord(id);
}

async function saveSkillMarkdown(text, { preferredId } = {}) {
  const parsed = parseFrontmatter(text);
  if (!parsed.name || !parsed.description) {
    const err = new Error('В SKILL.md нужны name и description в YAML');
    err.status = 400;
    err.expose = true;
    err.code = 'SKILL_YAML';
    throw err;
  }
  await ensureUserDir();
  const id = slugify(preferredId || parsed.name);
  const destDir = path.join(USER_DIR, id);
  await fsp.mkdir(destDir, { recursive: true });
  const header = [
    '---',
    `name: ${parsed.name}`,
    `description: ${parsed.description}`,
    `title: ${parsed.title || parsed.name}`,
    `author: ${parsed.author || 'Custom'}`,
    `category: ${parsed.category || 'productivity'}`,
    '---',
    '',
    parsed.body || '',
    '',
  ].join('\n');
  await fsp.writeFile(path.join(destDir, 'SKILL.md'), header, 'utf8');
  return getSkillRecord(id);
}

async function uploadSkillFile({ buffer, originalName, mime }) {
  const name = String(originalName || '').toLowerCase();
  let text = '';
  if (name.endsWith('.zip') || /zip/.test(mime || '')) {
    text = extractSkillMdFromZip(buffer);
  } else if (name.endsWith('.md') || /markdown|text/.test(mime || '')) {
    text = Buffer.from(buffer).toString('utf8');
  } else {
    const asText = Buffer.from(buffer).toString('utf8');
    if (asText.includes('---')) text = asText;
    else {
      const err = new Error('Нужен zip или SKILL.md');
      err.status = 400;
      err.expose = true;
      throw err;
    }
  }
  return saveSkillMarkdown(text);
}

async function removeUserSkill(rawId) {
  const id = safeId(rawId);
  if (!id) {
    const err = new Error('Некорректный skill');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  await Promise.all([USER_DIR, LEGACY_USER_DIR].map((root) => (
    fsp.rm(path.join(root, id), { recursive: true, force: true })
  )));
}

module.exports = {
  CATEGORIES,
  listSkills,
  getSkillRecord,
  getSkillPrompt,
  installMarketplace,
  uploadSkillFile,
  removeUserSkill,
  publicSkill,
  parseFrontmatter,
};
