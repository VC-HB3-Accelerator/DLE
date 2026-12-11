/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Фото, приложенные к ходу, живут в папке задачи до выбора варианта.
 * В медиатеку владельца отсюда ничего не пишется.
 * Папка удаляется, когда задача завершена, и раз в сутки — если старше 14 дней.
 */

const fs = require('fs/promises');
const path = require('path');

const ROOT = path.join(__dirname, '../uploads/media-agent/refs');
const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
const MIME_BY_EXT = Object.fromEntries(
  Object.entries(EXT_BY_MIME).map(([mime, ext]) => [ext, mime])
);
const MAX_REFS = 4;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SWEEP_FIRST_RUN_MS = 5 * 60 * 1000;

function jobDir(jobId, root = ROOT) {
  const id = String(jobId || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return path.join(root, id);
}

function refNumber(name) {
  const n = parseInt(path.basename(String(name || '')), 10);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Дописывает фото к уже сохранённым; в папке остаются последние MAX_REFS. */
async function saveRefs(jobId, images = [], existing = [], { root = ROOT } = {}) {
  const dir = jobDir(jobId, root);
  const kept = (Array.isArray(existing) ? existing : []).map((name) => path.basename(String(name)));
  const list = (Array.isArray(images) ? images : []).slice(-MAX_REFS);
  if (!dir || !list.length) return kept;
  await fs.mkdir(dir, { recursive: true });
  let next = kept.reduce((max, name) => Math.max(max, refNumber(name)), 0);
  const added = [];
  for (const image of list) {
    const ext = EXT_BY_MIME[String(image?.mime || '').toLowerCase()];
    if (!ext || !image.base64) continue;
    next += 1;
    const name = `${String(next).padStart(2, '0')}${ext}`;
    await fs.writeFile(path.join(dir, name), Buffer.from(String(image.base64), 'base64'));
    added.push(name);
  }
  const all = [...kept, ...added];
  const dropped = all.slice(0, Math.max(0, all.length - MAX_REFS));
  await Promise.all(dropped.map((name) => fs.rm(path.join(dir, name), { force: true })));
  return all.slice(-MAX_REFS);
}

async function loadRefs(job, { root = ROOT } = {}) {
  const dir = jobDir(job?.id, root);
  const names = Array.isArray(job?.plan?.reference_files) ? job.plan.reference_files : [];
  if (!dir || !names.length) return [];
  const out = [];
  for (const name of names.slice(-MAX_REFS)) {
    const base = path.basename(String(name));
    const mime = MIME_BY_EXT[path.extname(base).toLowerCase()];
    if (!mime) continue;
    try {
      const buf = await fs.readFile(path.join(dir, base));
      out.push({ mime, base64: buf.toString('base64') });
    } catch {
      /* файл убрали — идём без исходника, гейт техники остановит */
    }
  }
  return out;
}

const MAX_DOCS = 4;
const TEXT_DOC_RE = /\.(csv|tsv|txt)$/i;

/** Файлы хода (CSV, PDF, таблицы) — чтобы задача читала их и после «да», и после перезапуска. */
async function saveDocs(jobId, documents = [], { root = ROOT } = {}) {
  const dir = jobDir(jobId, root);
  const list = (Array.isArray(documents) ? documents : []).slice(0, MAX_DOCS);
  if (!dir || !list.length) return [];
  const docsDir = path.join(dir, 'docs');
  await fs.mkdir(docsDir, { recursive: true });
  const saved = [];
  for (const [i, doc] of list.entries()) {
    const buffer = Buffer.isBuffer(doc?.buffer) ? doc.buffer : Buffer.from(String(doc?.text || ''), 'utf8');
    if (!buffer.length) continue;
    const file = `doc-${i + 1}.bin`;
    await fs.writeFile(path.join(docsDir, file), buffer);
    saved.push({ file, filename: String(doc.filename || `file-${i + 1}`), mime: String(doc.mime || '') });
  }
  return saved;
}

async function loadDocs(jobId, files = [], { root = ROOT } = {}) {
  const dir = jobDir(jobId, root);
  if (!dir || !Array.isArray(files)) return [];
  const out = [];
  for (const entry of files.slice(0, MAX_DOCS)) {
    try {
      const buffer = await fs.readFile(path.join(dir, 'docs', path.basename(String(entry.file))));
      const isText = /csv|text\//i.test(entry.mime) || TEXT_DOC_RE.test(entry.filename);
      out.push({
        buffer,
        filename: entry.filename,
        mime: entry.mime,
        text: isText ? buffer.toString('utf8') : '',
      });
    } catch {
      /* папку убрали — file.parse ответит, что файла нет */
    }
  }
  return out;
}

async function removeRefs(jobId, { root = ROOT } = {}) {
  const dir = jobDir(jobId, root);
  if (!dir) return false;
  await fs.rm(dir, { recursive: true, force: true });
  return true;
}

async function sweepRefs({ root = ROOT, maxAgeMs = MAX_AGE_MS, now = Date.now() } = {}) {
  let entries = [];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !jobDir(entry.name, root)) continue;
    const dir = path.join(root, entry.name);
    try {
      const stat = await fs.stat(dir);
      if (now - stat.mtimeMs < maxAgeMs) continue;
      await fs.rm(dir, { recursive: true, force: true });
      removed += 1;
    } catch {
      /* папку уже убрали параллельно */
    }
  }
  return removed;
}

let sweepTimer = null;

async function runSweepOnce() {
  const logger = require('../utils/logger');
  try {
    const n = await sweepRefs();
    if (n) logger.info(`[orchJobRefs] удалено старых папок с образцами: ${n}`);
  } catch (e) {
    logger.error(`[orchJobRefs] sweep: ${e.message}`);
  }
}

function startSweepScheduler() {
  if (sweepTimer) return;
  setTimeout(runSweepOnce, SWEEP_FIRST_RUN_MS).unref();
  sweepTimer = setInterval(runSweepOnce, SWEEP_INTERVAL_MS);
  sweepTimer.unref();
}

module.exports = {
  ROOT,
  MAX_REFS,
  MAX_AGE_MS,
  saveRefs,
  loadRefs,
  saveDocs,
  loadDocs,
  removeRefs,
  sweepRefs,
  startSweepScheduler,
};
