'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { createCabinet } = require('./cabinet');
const { restoreNotebook, createNotebook } = require('./notebook');

/**
 * Lab-persist шкафа/тетрадок/багов в файлы.
 * Не трогает orchestrator_jobs / прод-таблицы (изоляция A1).
 * Корень по умолчанию: orchestrator/workspace/lab/<labId>/
 */

function defaultLabRoot(labId = 'default') {
  if (process.env.ORCH_LAB_ROOT) {
    return path.join(process.env.ORCH_LAB_ROOT, String(labId));
  }
  return path.join(__dirname, '../../workspace/lab', String(labId));
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function createLabStore({ labId = 'default', rootDir = null } = {}) {
  const root = rootDir || defaultLabRoot(labId);
  const notebooksDir = path.join(root, 'notebooks');
  const cabinetPath = path.join(root, 'cabinet.json');
  const bugsPath = path.join(root, 'bugs.jsonl');

  ensureDir(notebooksDir);

  function isLabEnabled() {
    return process.env.ORCH_LAB === '1' || process.env.ORCH_LAB === 'true';
  }

  function saveCabinet(cabinet) {
    ensureDir(root);
    const payload = {
      lab: true,
      savedAt: new Date().toISOString(),
      pages: cabinet.snapshot(),
    };
    fs.writeFileSync(cabinetPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return cabinetPath;
  }

  function loadCabinet() {
    const cabinet = createCabinet();
    if (!fs.existsSync(cabinetPath)) return cabinet;
    const raw = JSON.parse(fs.readFileSync(cabinetPath, 'utf8'));
    cabinet.loadSnapshot(raw.pages || []);
    return cabinet;
  }

  function saveNotebook(notebook) {
    ensureDir(notebooksDir);
    const snap = notebook.snapshot();
    const file = path.join(notebooksDir, `${snap.taskId}.json`);
    fs.writeFileSync(file, `${JSON.stringify({ lab: true, savedAt: new Date().toISOString(), notebook: snap }, null, 2)}\n`, 'utf8');
    return file;
  }

  function loadNotebook(taskId) {
    const file = path.join(notebooksDir, `${taskId}.json`);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return restoreNotebook(raw.notebook);
  }

  /**
   * Мини-панель багов: append-only журнал для редактора.
   * kinds: loop | bad_retrieve | version_sync | gate_reject | lost_goal | regulation_fail
   */
  function recordBug({ kind, taskId = null, message, detail = null } = {}) {
    ensureDir(root);
    const row = {
      at: new Date().toISOString(),
      kind: String(kind || 'unknown'),
      taskId,
      message: String(message || ''),
      detail: detail == null ? null : structuredClone(detail),
    };
    fs.appendFileSync(bugsPath, `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }

  function listBugs({ limit = 100 } = {}) {
    if (!fs.existsSync(bugsPath)) return [];
    const lines = fs.readFileSync(bugsPath, 'utf8').split('\n').filter(Boolean);
    const rows = lines.map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    }).filter(Boolean);
    return rows.slice(-Math.max(1, limit));
  }

  /** Удобный прогон: seed → fill → check; при fail пишет в bugs */
  function runContactObjectCheck(notebook, cabinet) {
    const objectSchema = cabinet.get('objects', 'form_schema');
    const regulation = cabinet.get('process', 'add_object_with_contact');
    const check = notebook.probeHoles({
      schemaPage: objectSchema,
      allowedKinds: regulation?.body?.allowedCardKinds,
    });
    if (!check.ok) {
      recordBug({
        kind: 'regulation_fail',
        taskId: notebook.snapshot().taskId,
        message: check.problems.join(', '),
        detail: {
          problems: check.problems,
          questions: check.questions,
          fieldDraft: notebook.snapshot().fieldDraft,
        },
      });
      if (!notebook.snapshot().goal) {
        recordBug({
          kind: 'lost_goal',
          taskId: notebook.snapshot().taskId,
          message: 'пустая цель при проверке регламента',
        });
      }
    }
    return check;
  }

  /**
   * DoD §2.3–2.4: «да» → связь в шкаф; при отказе — bug + черновик остаётся.
   */
  function acceptContactObjectLink(notebook, cabinet, { pageId = null } = {}) {
    const objectSchema = cabinet.get('objects', 'form_schema');
    const regulation = cabinet.get('process', 'add_object_with_contact');
    const result = notebook.acceptObjectLink(cabinet, {
      schemaPage: objectSchema,
      allowedKinds: regulation?.body?.allowedCardKinds,
      pageId,
    });
    if (!result.ok) {
      recordBug({
        kind: 'gate_reject',
        taskId: notebook.snapshot().taskId,
        message: (result.problems || []).join(', '),
        detail: { problems: result.problems, fieldDraft: notebook.snapshot().fieldDraft },
      });
      return result;
    }
    saveCabinet(cabinet);
    saveNotebook(notebook);
    return result;
  }

  return {
    root,
    isLabEnabled,
    saveCabinet,
    loadCabinet,
    saveNotebook,
    loadNotebook,
    recordBug,
    listBugs,
    runContactObjectCheck,
    acceptContactObjectLink,
    createNotebook,
  };
}

module.exports = {
  createLabStore,
  defaultLabRoot,
};
