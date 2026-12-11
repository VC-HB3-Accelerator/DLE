'use strict';

/**
 * Врезка шкафа/тетрадки в lead (срез B).
 * Включается только ORCH_CABINET=1 — иначе поведение lead без изменений.
 * ORCH_LAB=1 — дополнительно писать шкаф/тетрадку на диск (ORCH_LAB_ROOT).
 */

const fs = require('node:fs');
const path = require('node:path');

const MARKER = '<!--orch-notebook-->';

function candidateCabinetRoots() {
  const fromEnv = process.env.ORCH_CABINET_ROOT;
  return [
    fromEnv,
    path.join(__dirname, '..', '..', 'orchestrator', 'runtime', 'cabinet'),
    '/host-project/orchestrator/runtime/cabinet',
    path.join(__dirname, '..', 'orchestrator', 'runtime', 'cabinet'),
  ].filter(Boolean);
}

function resolveCabinetRoot() {
  for (const root of candidateCabinetRoots()) {
    if (fs.existsSync(path.join(root, 'index.js'))) return root;
  }
  const err = new Error(
    `orchCabinetBridge: не найден cabinet (${candidateCabinetRoots().join(' | ')})`
  );
  err.code = 'CABINET_MODULE_MISSING';
  throw err;
}

function enabled() {
  return process.env.ORCH_CABINET === '1' || process.env.ORCH_CABINET === 'true';
}

function labEnabled() {
  return process.env.ORCH_LAB === '1' || process.env.ORCH_LAB === 'true';
}

function loadCabinetApi() {
  // eslint-disable-next-line import/no-dynamic-require, global-require
  return require(resolveCabinetRoot());
}

function persistLabDisk(job) {
  if (!labEnabled() || !job?.lead?.notebook) return null;
  try {
    const { createCabinet, restoreNotebook, createLabStore } = loadCabinetApi();
    const lab = createLabStore({ labId: 'lead' });
    const cabinet = createCabinet();
    if (job.lead.cabinet?.pages) cabinet.loadSnapshot(job.lead.cabinet.pages);
    lab.saveCabinet(cabinet);
    const nb = restoreNotebook(job.lead.notebook);
    lab.saveNotebook(nb);
    return lab.root;
  } catch (e) {
    console.warn('[orchCabinetBridge] lab persist:', e.message || e);
    return null;
  }
}

function inferCardKind(text) {
  const t = String(text || '').toLowerCase();
  if (/магазин|товар|store|sku|цен[аыу]\s*\+|pay_token|токен\s+оплат/.test(t) && !/объявлен/.test(t)) {
    return 'store';
  }
  if (/объявлен|listing|продать|продаю|продаём|продаем|продаж[аеиую]/.test(t)) return 'listing';
  return null;
}

function inferCatalogSection(text) {
  const t = String(text || '').toLowerCase();
  if (/оборудован|компрессор|станок|генератор|equipment/.test(t)) return 'equipment';
  if (/спецтех|экскават|трактор|погрузчик|\bspecial\b/.test(t)) return 'special';
  if (/авто|машин|внедорож|седан|voyah|lada|\bauto\b/.test(t)) return 'auto';
  return null;
}

function initNotebook(job, { message = '', runMode = 'ask' } = {}) {
  if (!enabled()) return null;
  const { createCabinet, createNotebook, fixtures } = loadCabinetApi();
  const cabinet = createCabinet();
  fixtures.seedCabinet(cabinet);
  const text = String(message || '').trim();
  const nb = createNotebook({
    taskId: job.id,
    goal: text.slice(0, 500),
    doneCriterion: fixtures.PROCESS_REGULATION_V0.doneCriterion,
    runMode,
  });
  nb.setUserDelta(text.slice(0, 2000));
  const seed = {};
  const kind = inferCardKind(text);
  const section = inferCatalogSection(text);
  if (kind) seed.card_kind = kind;
  if (section) seed.catalog_section = section;
  if (job.owner_user_id) seed.contact_id = job.owner_user_id;
  if (Object.keys(seed).length) nb.setFieldDraft(seed);
  job.lead.cabinet = { pages: cabinet.snapshot() };
  job.lead.notebook = nb.snapshot();
  refreshRegulation(job);
  syncMessages(job);
  persistLabDisk(job);
  return job.lead.notebook_packet;
}

function notebookApi(job) {
  if (!job?.lead?.notebook) return null;
  const { restoreNotebook } = loadCabinetApi();
  return restoreNotebook(job.lead.notebook);
}

function cabinetFromJob(job) {
  const { createCabinet } = loadCabinetApi();
  const cabinet = createCabinet();
  if (job?.lead?.cabinet?.pages) cabinet.loadSnapshot(job.lead.cabinet.pages);
  return cabinet;
}

function regulationArgs(job, cabinet) {
  const { fixtures } = loadCabinetApi();
  const objectSchema = cabinet.get('objects', 'form_schema')
    || (() => {
      fixtures.seedCabinet(cabinet);
      return cabinet.get('objects', 'form_schema');
    })();
  const regulation = cabinet.get('process', 'add_object_with_contact');
  return {
    schemaPage: objectSchema,
    allowedKinds: regulation?.body?.allowedCardKinds || fixtures.PROCESS_REGULATION_V0.allowedCardKinds,
  };
}

/**
 * DoD → lead: разведка дыр + запись bugs в lab.
 */
function refreshRegulation(job) {
  if (!enabled() || !job?.lead?.notebook) return null;
  const nb = notebookApi(job);
  if (!nb) return null;
  const cabinet = cabinetFromJob(job);
  const args = regulationArgs(job, cabinet);
  const holes = nb.probeHoles(args);
  const fingerprint = holes.problems.slice().sort().join('|');
  const prevFp = job.lead.holes_fp || '';
  job.lead.holes = {
    ok: holes.ok,
    problems: holes.problems,
    questions: holes.questions,
  };
  job.lead.holes_fp = fingerprint;
  if (!holes.ok && labEnabled() && fingerprint && fingerprint !== prevFp) {
    try {
      const { createLabStore } = loadCabinetApi();
      const lab = createLabStore({ labId: 'lead' });
      lab.recordBug({
        kind: holes.problems.includes('empty_goal') ? 'lost_goal' : 'regulation_fail',
        taskId: nb.snapshot().taskId,
        message: holes.problems.join(', '),
        detail: { problems: holes.problems, questions: holes.questions },
      });
    } catch (e) {
      console.warn('[orchCabinetBridge] lab bug:', e.message || e);
    }
  }
  return holes;
}

function persistNotebook(job, nb) {
  job.lead.notebook = nb.snapshot();
  job.lead.notebook_packet = nb.buildTurnPacket();
  refreshRegulation(job);
  if (job.lead.holes) {
    job.lead.notebook_packet = {
      ...job.lead.notebook_packet,
      holes: job.lead.holes,
    };
  }
  persistLabDisk(job);
}

function applyUserDelta(job, text) {
  if (!enabled() || !job?.lead?.notebook) return;
  const nb = notebookApi(job);
  if (!nb) return;
  nb.setUserDelta(String(text || '').trim().slice(0, 2000));
  // Цель задачи — с первого сообщения; не подменять title/excerpt из следующих реплик.
  if (!nb.snapshot().goal) {
    nb.setGoal(String(text || '').trim().slice(0, 500));
  }
  persistNotebook(job, nb);
}

/**
 * DoD §2.3: «да» редактора → лист связи в шкаф (lab/lead).
 */
function acceptObjectLink(job, { pageId = null } = {}) {
  if (!enabled() || !job?.lead?.notebook) {
    return { ok: false, problems: ['cabinet_disabled'] };
  }
  const nb = notebookApi(job);
  if (!nb) return { ok: false, problems: ['no_notebook'] };
  const cabinet = cabinetFromJob(job);
  const args = regulationArgs(job, cabinet);
  const result = nb.acceptObjectLink(cabinet, { ...args, pageId });
  job.lead.cabinet = { pages: cabinet.snapshot() };
  if (!result.ok && labEnabled()) {
    try {
      const { createLabStore } = loadCabinetApi();
      createLabStore({ labId: 'lead' }).recordBug({
        kind: 'gate_reject',
        taskId: nb.snapshot().taskId,
        message: (result.problems || []).join(', '),
        detail: { problems: result.problems },
      });
    } catch (e) {
      console.warn('[orchCabinetBridge] gate_reject:', e.message || e);
    }
  }
  persistNotebook(job, nb);
  syncMessages(job);
  return result;
}

/**
 * После успешного tool — факты в fieldDraft / done (харнес, не промпт).
 * Вызывать из lead recordTool.
 */
function afterToolSuccess(job, toolId, args = {}, result = {}) {
  if (!enabled() || !job?.lead?.notebook) return null;
  if (result?.error || result?.code) return null;
  const nb = notebookApi(job);
  if (!nb) return null;

  if (toolId === 'listing.create_draft' || toolId === 'store.create_draft') {
    const brief = args.brief && typeof args.brief === 'object' ? args.brief : {};
    const cardKind = toolId === 'store.create_draft' ? 'store' : 'listing';
    const pageId = result.page_id || result.product_id || result.id || null;
    const patch = {
      card_kind: cardKind,
      title: String(brief.title || result.brief?.title || '').trim() || undefined,
      excerpt: String(brief.excerpt || result.brief?.excerpt || '').trim() || undefined,
      contact_id: brief.owner_user_id || result.owner_user_id || job.owner_user_id || undefined,
    };
    if (brief.catalog?.section) patch.catalog_section = brief.catalog.section;
    if (cardKind === 'store') {
      if (brief.store?.price_units != null) patch.price_units = brief.store.price_units;
      if (brief.store?.pay_token_address) patch.pay_token_address = brief.store.pay_token_address;
    }
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== ''));
    nb.setFieldDraft({ ...nb.snapshot().fieldDraft, ...clean });
    nb.markDone({
      tool: toolId,
      page_id: pageId,
      product_id: result.product_id || null,
    });
    if (pageId) {
      nb.addDraft({
        kind: cardKind,
        pageId: Number(pageId) || pageId,
        body: { brief: clean, result_tool: toolId },
      });
    }
    persistNotebook(job, nb);
    syncMessages(job);
    return nb.snapshot();
  }

  if (toolId === 'image.find_reference' && Array.isArray(result.references) && result.references.length) {
    nb.setFieldDraft({
      ...nb.snapshot().fieldDraft,
      has_reference: true,
      reference_file: String(result.references[0].file || ''),
    });
    persistNotebook(job, nb);
    syncMessages(job);
    return nb.snapshot();
  }

  return null;
}

function syncMessages(job) {
  if (!enabled() || !job?.lead?.notebook || !Array.isArray(job.lead.messages)) return;
  const nb = notebookApi(job);
  if (!nb) return;
  refreshRegulation(job);
  const packet = {
    ...nb.buildTurnPacket(),
    holes: job.lead.holes || null,
  };
  job.lead.notebook_packet = packet;
  const holeLines = packet.holes && !packet.holes.ok && Array.isArray(packet.holes.questions)
    ? ['Дыры регламента (спросить у редактора, не угадывать):', ...packet.holes.questions.map((q) => `- ${q}`)]
    : [];
  const block = [
    MARKER,
    'Тетрадка задачи (протокол харнеса: факты задачи, не характер ассистента):',
    JSON.stringify(packet),
    ...holeLines,
  ].join('\n');
  const msgs = job.lead.messages;
  const idx = msgs.findIndex(
    (m) => m && m.role === 'system' && String(m.content || '').includes(MARKER)
  );
  const entry = { role: 'system', content: block };
  if (idx >= 0) msgs[idx] = entry;
  else if (msgs[0]?.role === 'system') msgs.splice(1, 0, entry);
  else msgs.unshift(entry);
}

function attachView(job, base) {
  if (!enabled() || !job?.lead?.notebook) return base;
  if (!job.lead.holes) refreshRegulation(job);
  return {
    ...base,
    notebook: job.lead.notebook_packet || notebookApi(job)?.buildTurnPacket() || null,
    holes: job.lead.holes || null,
  };
}

module.exports = {
  MARKER,
  enabled,
  labEnabled,
  resolveCabinetRoot,
  initNotebook,
  applyUserDelta,
  afterToolSuccess,
  refreshRegulation,
  acceptObjectLink,
  syncMessages,
  attachView,
  persistLabDisk,
};
