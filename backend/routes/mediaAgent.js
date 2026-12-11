/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const path = require('path');
const express = require('express');
const multer = require('multer');
const { requireAuth } = require('../middleware/auth');
const { PERMISSIONS } = require('/app/shared/permissions');
const roleActionCapabilitiesService = require('../services/roleActionCapabilitiesService');
const logger = require('../utils/logger');
const mediaAgent = require('../services/mediaAgentService');
const mediaAgentSkills = require('../services/agentSkillsService');
const mediaAgentSessions = require('../services/mediaAgentSessionService');
const mediaAgentContactPrefs = require('../services/mediaAgentContactPrefsService');
const listingPool = require('../services/listingImagePoolService');
const { assertOwned, resolveTargetOwnerUserId } = require('../services/orchOwnerGuard');
const { errorStatus, publicErrorMessage, httpError } = require('../utils/publicError');

const router = express.Router();

function isTurnFile(file) {
  const mime = String(file?.mimetype || '');
  const name = String(file?.originalname || '');
  if (/^image\//i.test(mime)) return true;
  if (/csv|text\/plain|pdf|spreadsheet|excel/i.test(mime)) return true;
  return /\.(csv|tsv|txt|pdf|xlsx|xls)$/i.test(name);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 6 },
  fileFilter: (req, file, cb) => {
    if (isTurnFile(file)) return cb(null, true);
    cb(httpError(400, 'Нужны изображения, CSV, текст или PDF'));
  },
});

const skillUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || '');
    const mime = String(file.mimetype || '');
    if (/csv|text\/plain/i.test(mime) || /\.csv$/i.test(name)) return cb(null, true);
    cb(httpError(400, 'Нужен CSV-файл'));
  },
});

async function roleOf(req) {
  const userId = req.session?.userId || null;
  if (!userId) return null;
  const accessResolver = require('../services/accessResolverService');
  const access = await accessResolver.resolveAccess(userId);
  return access.role || 'user';
}

async function requireCap(req, res, permission, message) {
  const userId = req.session?.userId || null;
  if (!userId) {
    res.status(403).json({ success: false, error: 'Нет прав' });
    return false;
  }
  try {
    const role = await roleOf(req);
    if (!(await roleActionCapabilitiesService.roleHasPermission(role, permission))) {
      res.status(403).json({ success: false, error: message });
      return false;
    }
    return true;
  } catch {
    res.status(403).json({ success: false, error: 'Нет прав' });
    return false;
  }
}

async function requireOrchUser(req, res) {
  return requireCap(req, res, PERMISSIONS.USE_ORCHESTRATOR, 'Нет доступа к оркестратору');
}

/** Проверка поля `permission` инструмента главного агента по роли сессии. */
function permissionChecker(req) {
  return require('../services/orchPermissions').canForUser(req.session?.userId || null);
}

async function requireSkillAdmin(req, res) {
  return requireCap(req, res, PERMISSIONS.MANAGE_SETTINGS, 'Нужны права на настройки');
}

function sendHidden(res, message = 'Задача не найдена') {
  return res.status(404).json({ success: false, error: message });
}

function ownedOrHidden(record, sessionUserId) {
  try {
    assertOwned(record, sessionUserId);
    return true;
  } catch {
    return false;
  }
}

function sendErr(res, e, fallback) {
  const status = errorStatus(e);
  if (status >= 500) logger.error('[media-agent]', e);
  else logger.warn('[media-agent]', e.message);
  return res.status(status).json({
    success: false,
    code: e.code,
    error: publicErrorMessage(e, fallback, status),
    questions: e.questions || undefined,
  });
}

function sendUploadErr(res, err, fallback) {
  const status = err instanceof multer.MulterError ? 400 : errorStatus(err);
  if (status >= 500) logger.error('[media-agent] upload', err);
  return res.status(status).json({ success: false, error: publicErrorMessage(err, fallback, status) });
}

router.get('/status', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const qwen = await mediaAgent.hasQwenKey();
    const orchQuota = require('../services/orchQuota');
    const orchSpawn = require('../services/orchSpawn');
    res.json({
      success: true,
      qwenConfigured: qwen,
      quota: orchQuota.snapshot(),
      agents: orchSpawn.WORKERS,
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось проверить статус');
  }
});

router.get('/skills', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await mediaAgentSkills.listSkills();
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить skills');
  }
});

router.post('/skills/install', requireAuth, async (req, res) => {
  try {
    if (!(await requireSkillAdmin(req, res))) return;
    const rec = await mediaAgentSkills.installMarketplace(req.body?.id);
    res.json({
      success: true,
      skill: rec ? mediaAgentSkills.publicSkill(rec.parsed, {
        id: rec.id,
        source: 'user',
        installed: true,
      }) : null,
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось установить skill');
  }
});

router.post('/skills/upload', requireAuth, (req, res, next) => {
  skillUpload.single('file')(req, res, (err) => {
    if (err) return sendUploadErr(res, err, 'Файл не принят');
    return next();
  });
}, async (req, res) => {
  try {
    if (!(await requireSkillAdmin(req, res))) return;
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, error: 'Нужен zip или SKILL.md' });
    }
    const rec = await mediaAgentSkills.uploadSkillFile({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mime: req.file.mimetype,
    });
    res.json({
      success: true,
      skill: rec ? mediaAgentSkills.publicSkill(rec.parsed, {
        id: rec.id,
        source: 'user',
        installed: true,
      }) : null,
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить skill');
  }
});

router.delete('/skills/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireSkillAdmin(req, res))) return;
    await mediaAgentSkills.removeUserSkill(req.params.id);
    res.json({ success: true });
  } catch (e) {
    sendErr(res, e, 'Не удалось удалить skill');
  }
});

router.post('/turn', requireAuth, (req, res, next) => {
  upload.array('examples', 6)(req, res, (err) => {
    if (err) return sendUploadErr(res, err, 'Файл не принят');
    return next();
  });
}, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const message = String(req.body?.message || '').trim();
    const history = mediaAgent.parseHistory(req.body?.history);
    const fromFiles = mediaAgent.filesToImages(req.files);
    const fromDrive = await mediaAgent.imagesFromDriveIds(
      mediaAgent.parseIdList(req.body?.driveIds),
      req.session.userId
    );
    const images = [...fromFiles, ...fromDrive].slice(0, 4);
    const documents = mediaAgent.filesToDocuments(req.files);
    const targetOwnerUserId = resolveTargetOwnerUserId({
      sessionUserId: req.session.userId,
      requestedTarget: req.body?.targetOwnerUserId,
      canWriteForeign: false,
    });
    const data = await mediaAgent.startTurn({
      message,
      history,
      sessionId: String(req.body?.sessionId || '').trim(),
      images,
      skillId: String(req.body?.skillId || '').trim(),
      ownerUserId: req.session.userId || null,
      authorAddress: req.session.address || 'media-agent',
      targetOwnerUserId,
      csvText: String(req.body?.csvText || ''),
      sourceFile: String(req.body?.csvName || '').trim() || null,
      documents,
      mentions: require('../services/orchMentions').normalize(req.body?.mentions),
      planMode: ['1', 'true'].includes(String(req.body?.planMode || '')),
      leadModel: String(req.body?.leadModel || '').slice(0, 200),
      can: permissionChecker(req),
      background: true,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось обработать запрос');
  }
});

router.get('/lead/:id/trace', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const trace = await require('../services/orchLeadLoop').trace({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, trace });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить разбор хода');
  }
});

router.get('/lead-models', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const models = await require('../services/orchModelRouter').listLeadModels();
    res.json({ success: true, models });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить список моделей');
  }
});

router.get('/model-prices', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const prices = await require('../services/orchModelPrices').list();
    res.json({ success: true, prices });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить цены моделей');
  }
});

router.put('/model-prices', requireAuth, async (req, res) => {
  try {
    if (!(await requireSkillAdmin(req, res))) return;
    const prices = await require('../services/orchModelPrices').save(req.body?.prices, req.session.userId);
    res.json({ success: true, prices });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить цены моделей');
  }
});

router.get('/mentions', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchMentions').search({
      ownerUserId: req.session.userId,
      query: String(req.query?.q || ''),
      sessionId: String(req.query?.sessionId || '') || null,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось найти');
  }
});

router.get('/lead/:id/undo', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const plan = await require('../services/orchLeadLoop').undoPlan({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, ...plan });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить план отмены');
  }
});

router.post('/lead/:id/undo', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').undoTurn({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось отменить ход');
  }
});

router.get('/lead/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').getView({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить задачу');
  }
});

router.get('/lead/:id/refs/:file', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const id = String(req.params.id || '');
    const file = String(req.params.file || '');
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{2,3}\.(jpg|png|webp|gif)$/i.test(file)) {
      return sendHidden(res, 'Образец не найден');
    }
    const job = await require('../services/orchJobStore').getJob(id);
    if (!job || !ownedOrHidden(job, req.session.userId) || !(job.plan?.reference_files || []).includes(file)) {
      return sendHidden(res, 'Образец не найден');
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(require('../services/orchJobRefs').ROOT, id, file));
  } catch (e) {
    sendErr(res, e, 'Не удалось отдать образец');
  }
});

router.post('/lead/:id/decision', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const lead = require('../services/orchLeadLoop');
    const data = await lead.decide({
      jobId: String(req.params.id || ''),
      decision: String(req.body?.decision || ''),
      ownerUserId: req.session.userId,
      can: permissionChecker(req),
    }, { background: true });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось применить решение');
  }
});

router.post('/lead/:id/continue', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').continueJob({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
      can: permissionChecker(req),
    }, { background: true });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось продолжить задачу');
  }
});

router.post('/lead/:id/answer', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').answer({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
      optionIds: Array.isArray(req.body?.option_ids) ? req.body.option_ids.map(String) : [],
      text: String(req.body?.text || ''),
      can: permissionChecker(req),
    }, { background: true });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось передать ответ');
  }
});

router.post('/lead/:id/message', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').steer({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
      text: String(req.body?.text || ''),
      can: permissionChecker(req),
    }, { background: true });
    res.json({ success: true, accepted: data.accepted, ...data.view });
  } catch (e) {
    sendErr(res, e, 'Не удалось передать сообщение');
  }
});

router.get('/memory', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const notes = await require('../services/orchMemory').listNotes({ ownerUserId: req.session.userId });
    res.json({ success: true, notes });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить память');
  }
});

router.post('/memory', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const note = await require('../services/orchMemory').addNote({
      ownerUserId: req.session.userId,
      text: String(req.body?.text || ''),
      source: 'manual',
    });
    res.json({ success: true, note });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить заметку');
  }
});

router.delete('/memory/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    await require('../services/orchMemory').removeNote({
      ownerUserId: req.session.userId,
      id: String(req.params.id || ''),
    });
    res.json({ success: true });
  } catch (e) {
    sendErr(res, e, 'Не удалось удалить заметку');
  }
});

router.post('/lead/:id/cancel', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchLeadLoop').cancel({
      jobId: String(req.params.id || ''),
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось остановить задачу');
  }
});

async function requireAgentEditor(req, res) {
  if (!(await requireOrchUser(req, res))) return false;
  return requireCap(req, res, PERMISSIONS.MANAGE_SETTINGS, 'Помощников настраивает только редактор');
}

router.get('/instance-tools', requireAuth, async (req, res) => {
  try {
    if (!(await requireCap(req, res, PERMISSIONS.MANAGE_SETTINGS, 'Нужны права на настройки'))) return;
    const data = await require('../services/orchInstanceSettingsService').listToolsForAdmin();
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить инструменты');
  }
});

router.put('/instance-tools', requireAuth, async (req, res) => {
  try {
    if (!(await requireCap(req, res, PERMISSIONS.MANAGE_SETTINGS, 'Нужны права на настройки'))) return;
    const data = await require('../services/orchInstanceSettingsService').saveDisabledTools(
      req.body || {},
      req.session?.userId || null
    );
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить инструменты');
  }
});

router.get('/agents', requireAuth, async (req, res) => {
  try {
    if (!(await requireAgentEditor(req, res))) return;
    const custom = require('../services/orchCustomAgents');
    const registry = require('../services/orchAgentRegistry');
    const agents = await custom.listAgents();
    res.json({
      success: true,
      agents,
      system: (registry.loadRegistry().agents || [])
        .filter((agent) => agent.delegate === true)
        .map((agent) => ({ id: agent.id, title: agent.title, description: agent.description, tools: agent.tools })),
      allowed_tools: custom.ALLOWED_TOOLS,
      max_agents: custom.MAX_AGENTS,
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить помощников');
  }
});

router.post('/agents', requireAuth, async (req, res) => {
  try {
    if (!(await requireAgentEditor(req, res))) return;
    const agent = await require('../services/orchCustomAgents').createAgent(req.body || {}, {
      userId: req.session.userId,
    });
    res.json({ success: true, agent });
  } catch (e) {
    sendErr(res, e, 'Не удалось создать помощника');
  }
});

router.put('/agents/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireAgentEditor(req, res))) return;
    const agent = await require('../services/orchCustomAgents').updateAgent(req.params.id, req.body || {});
    res.json({ success: true, agent });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить помощника');
  }
});

router.delete('/agents/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireAgentEditor(req, res))) return;
    await require('../services/orchCustomAgents').removeAgent(req.params.id);
    res.json({ success: true });
  } catch (e) {
    sendErr(res, e, 'Не удалось удалить помощника');
  }
});

router.get('/jobs', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const orchJobStore = require('../services/orchJobStore');
    const jobs = await orchJobStore.listRecentJobs({
      ownerUserId: req.session.userId || null,
      limit: 20,
    });
    const { jobSummary } = require('../services/orchJobView');
    res.json({
      success: true,
      jobs: (jobs || []).filter(Boolean).map(jobSummary),
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить список задач');
  }
});

router.get('/jobs/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const job = await mediaAgent.getJob(req.params.id);
    if (!job || !ownedOrHidden(job, req.session.userId)) {
      return sendHidden(res);
    }
    res.json({ success: true, job: mediaAgent.publicJob(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить статус');
  }
});

router.post('/jobs/:id/cancel', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const existing = await mediaAgent.getJob(req.params.id);
    if (!existing || !ownedOrHidden(existing, req.session.userId)) {
      return sendHidden(res);
    }
    const lead = require('../services/orchLeadLoop');
    if (existing.kind === lead.JOB_KIND) {
      const data = await lead.cancel({ jobId: existing.id, ownerUserId: req.session.userId });
      return res.json({ success: true, job: { id: existing.id, status: data.job.status, kind: existing.kind } });
    }
    const job = await mediaAgent.cancelJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Задача не найдена' });
    }
    res.json({ success: true, job });
  } catch (e) {
    sendErr(res, e, 'Не удалось отменить задачу');
  }
});

router.post('/listing-pool/start', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const brand = String(req.body?.brand || '').trim();
    const model = String(req.body?.model || '').trim();
    const target = Number(req.body?.target) || 8;
    if (!brand || !model) {
      return res.status(400).json({ success: false, error: 'Нужны brand и model' });
    }
    const pool = await listingPool.startPool({
      brand,
      model,
      target,
      ownerUserId: req.session.userId || null,
    });
    res.json({ success: true, pool });
  } catch (e) {
    sendErr(res, e, 'Не удалось собрать пул фото');
  }
});

router.get('/listing-pool/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    let job = listingPool.getJob(req.params.id);
    if (!job || !ownedOrHidden(job, req.session.userId)) {
      return sendHidden(res, 'Пул не найден');
    }
    res.json({ success: true, pool: listingPool.publicJob(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить пул');
  }
});

router.delete('/listing-pool/:id/photos/:file', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const existing = listingPool.getJob(req.params.id);
    if (!existing || !ownedOrHidden(existing, req.session.userId)) {
      return sendHidden(res, 'Пул не найден');
    }
    const pool = await listingPool.dropAndRefill(req.params.id, req.params.file);
    res.json({ success: true, pool });
  } catch (e) {
    sendErr(res, e, 'Не удалось заменить фото');
  }
});

router.post('/listing-pool/:id/drop', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const existing = listingPool.getJob(req.params.id);
    if (!existing || !ownedOrHidden(existing, req.session.userId)) {
      return sendHidden(res, 'Пул не найден');
    }
    const files = Array.isArray(req.body?.files) ? req.body.files.map(String) : [];
    if (!files.length) {
      return res.status(400).json({ success: false, error: 'Нужен files[]' });
    }
    const pool = await listingPool.dropManyAndRefill(req.params.id, files);
    res.json({ success: true, pool });
  } catch (e) {
    sendErr(res, e, 'Не удалось заменить фото');
  }
});

router.get('/listing-pool/:id/files/:file', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const existing = listingPool.getJob(req.params.id);
    if (!existing || !ownedOrHidden(existing, req.session.userId)) {
      return sendHidden(res, 'Пул не найден');
    }
    const abs = listingPool.resolvePoolFile(req.params.id, req.params.file);
    if (!abs) return res.status(404).json({ success: false, error: 'Файл не найден' });
    const pathMod = require('path');
    const base = pathMod.basename(abs);
    const ascii = base.replace(/[^\x20-\x7E]/g, '_') || 'pool.bin';
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(base)}`
    );
    res.sendFile(abs);
  } catch (e) {
    sendErr(res, e, 'Не удалось отдать файл');
  }
});

const listingBatch = require('../services/listingBatchService');
const orchProviderBridge = require('../services/orchProviderBridge');

router.get('/orch/capabilities', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const caps = await orchProviderBridge.getOrchCapabilitySnapshot();
    let routing = null;
    try {
      routing = await require('../services/orchModelRouter').getRoutingTable();
    } catch (e) {
      routing = { error: e.message };
    }
    res.json({ success: true, capabilities: { ...caps, routing } });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить capabilities оркестратора');
  }
});

router.get('/listing-batch', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const orchJobStore = require('../services/orchJobStore');
    const jobs = await orchJobStore.listRecentJobs({
      ownerUserId: req.session.userId || null,
      limit: 20,
    });
    res.json({
      success: true,
      jobs: (jobs || [])
        .filter((job) => job?.kind === 'listing_media_batch')
        .map((job) => listingBatch.publicBatch(job))
        .filter(Boolean),
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить список batch');
  }
});

router.post('/listing-batch/csv', requireAuth, (req, res, next) => {
  csvUpload.single('csv')(req, res, (err) => {
    if (err) return sendUploadErr(res, err, 'CSV не принят');
    return next();
  });
}, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, error: 'Нужен CSV-файл' });
    }
    const listingCsv = require('../services/listingCsv');
    const parsed = listingCsv.parseListingCsv(req.file.buffer.toString('utf8'));
    res.json({
      success: true,
      source_file: req.file.originalname || 'upload.csv',
      rows: parsed.rows,
      candidates: parsed.candidates,
    });
  } catch (e) {
    sendErr(res, e, 'Не удалось разобрать CSV');
  }
});

router.get('/listing-batch/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const job = await listingBatch.getBatch(req.params.id);
    if (!job || !ownedOrHidden(job, req.session.userId)) {
      return sendHidden(res, 'Batch не найден');
    }
    res.json({ success: true, batch: listingBatch.publicBatch(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось получить batch');
  }
});

router.post('/listing-batch/:id/tick', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const job = await listingBatch.tickBatch(req.params.id, {
      ownerUserId: req.session.userId || null,
    });
    res.json({ success: true, batch: listingBatch.publicBatch(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось обновить batch');
  }
});

router.post('/listing-batch/:id/respond', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const type = String(req.body?.type || 'continue').toLowerCase();
    const files = Array.isArray(req.body?.files) ? req.body.files.map(String) : undefined;
    const job = await listingBatch.respondBatch(
      req.params.id,
      {
        type,
        files,
        text: req.body?.text,
        answers: req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : undefined,
      },
      { ownerUserId: req.session.userId || null }
    );
    res.json({ success: true, batch: listingBatch.publicBatch(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось ответить на soft-ask');
  }
});

router.post('/listing-batch/:id/approval', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const job = await listingBatch.decideBatchPlan(
      req.params.id,
      String(req.body?.decision || '').toLowerCase(),
      { ownerUserId: req.session.userId || null }
    );
    res.json({ success: true, batch: listingBatch.publicBatch(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось обработать решение по плану');
  }
});

router.post('/listing-batch/:id/cancel', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const job = await listingBatch.cancelBatch(req.params.id, {
      ownerUserId: req.session.userId || null,
    });
    res.json({ success: true, batch: listingBatch.publicBatch(job) });
  } catch (e) {
    sendErr(res, e, 'Не удалось отменить batch');
  }
});

router.get('/sessions', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const sessions = await mediaAgentSessions.listSessions({
      ownerUserId: req.session.userId,
      contactUserId: req.query.contactId,
    });
    res.json({ success: true, sessions });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить историю');
  }
});

function scheduleInput(body = {}) {
  const keys = ['title', 'prompt', 'kind', 'time', 'date', 'weekdays', 'month_day', 'allow_tools', 'lead_model', 'enabled'];
  return Object.fromEntries(keys.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
}

router.get('/schedules', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const schedules = await require('../services/orchSchedules').list({ ownerUserId: req.session.userId });
    res.json({ success: true, schedules });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить расписание');
  }
});

router.post('/schedules', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const schedule = await require('../services/orchSchedules').create({
      ownerUserId: req.session.userId,
      ...scheduleInput(req.body),
    });
    res.json({ success: true, schedule });
  } catch (e) {
    sendErr(res, e, 'Не удалось создать задачу по расписанию');
  }
});

router.patch('/schedules/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const schedule = await require('../services/orchSchedules').update({
      ownerUserId: req.session.userId,
      id: req.params.id,
      ...scheduleInput(req.body),
    });
    res.json({ success: true, schedule });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить задачу по расписанию');
  }
});

router.delete('/schedules/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchSchedules').remove({ ownerUserId: req.session.userId, id: req.params.id });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось удалить задачу по расписанию');
  }
});

router.post('/schedules/:id/run', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const data = await require('../services/orchSchedules').runNow({ ownerUserId: req.session.userId, id: req.params.id });
    res.json({ success: true, ...data });
  } catch (e) {
    sendErr(res, e, 'Не удалось запустить задачу');
  }
});

router.post('/schedules/:id/seen', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    await require('../services/orchSchedules').seen({ ownerUserId: req.session.userId, id: req.params.id });
    res.json({ success: true });
  } catch (e) {
    sendErr(res, e, 'Не удалось отметить');
  }
});

router.get('/sessions/search', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const results = await mediaAgentSessions.searchSessions({
      ownerUserId: req.session.userId,
      query: String(req.query?.q || '').slice(0, 200),
    });
    res.json({ success: true, results });
  } catch (e) {
    sendErr(res, e, 'Не удалось найти в чатах');
  }
});

router.post('/sessions', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const session = await mediaAgentSessions.ensureLiveSession({
      ownerUserId: req.session.userId,
      contactUserId: req.body?.contactId,
    });
    res.json({ success: true, session });
  } catch (e) {
    sendErr(res, e, 'Не удалось открыть беседу');
  }
});

router.post('/sessions/fresh', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const session = await mediaAgentSessions.startFreshSession({
      ownerUserId: req.session.userId,
      contactUserId: req.body?.contactId,
    });
    res.json({ success: true, session });
  } catch (e) {
    sendErr(res, e, 'Не удалось открыть новую беседу');
  }
});

router.post('/sessions/:id/resume', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const session = await mediaAgentSessions.resumeSession({
      id: req.params.id,
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, session });
  } catch (e) {
    sendErr(res, e, 'Не удалось открыть беседу');
  }
});

router.put('/sessions/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const session = await mediaAgentSessions.upsertSession({
      id: req.params.id,
      ownerUserId: req.session.userId,
      contactUserId: req.body?.contactId,
      title: req.body?.title,
      skillId: req.body?.skillId,
      messages: req.body?.messages,
    });
    res.json({ success: true, session });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить сессию');
  }
});

router.patch('/sessions/:id/settings', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const session = await mediaAgentSessions.updateSettings({
      id: req.params.id,
      ownerUserId: req.session.userId,
      planMode: req.body?.planMode,
      leadModel: req.body?.leadModel,
    });
    res.json({ success: true, session });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить настройки беседы');
  }
});

router.delete('/sessions/:id', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const result = await mediaAgentSessions.deleteSession({
      id: req.params.id,
      ownerUserId: req.session.userId,
    });
    res.json({ success: true, ...result });
  } catch (e) {
    sendErr(res, e, 'Не удалось удалить сессию');
  }
});

router.get('/contact-prefs/:contactId', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const prefs = await mediaAgentContactPrefs.getPrefs({
      ownerUserId: req.session.userId,
      contactUserId: req.params.contactId,
    });
    res.json({ success: true, prefs });
  } catch (e) {
    sendErr(res, e, 'Не удалось загрузить режим AI');
  }
});

router.put('/contact-prefs/:contactId', requireAuth, async (req, res) => {
  try {
    if (!(await requireOrchUser(req, res))) return;
    const prefs = await mediaAgentContactPrefs.setAiEnabled({
      ownerUserId: req.session.userId,
      contactUserId: req.params.contactId,
      aiEnabled: Boolean(req.body?.aiEnabled),
    });
    res.json({ success: true, prefs });
  } catch (e) {
    sendErr(res, e, 'Не удалось сохранить режим AI');
  }
});

module.exports = router;
