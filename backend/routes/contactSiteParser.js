/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { PERMISSIONS } = require('../shared/permissions');
const contactSiteParserService = require('../services/contactSiteParserService');
const { errorStatus } = require('../utils/publicError');

async function ensureParserAccess(req, res, { settingsOnly = false } = {}) {
  const accessResolver = require('../services/accessResolverService');
  const userId = req.user?.id || req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Требуется аутентификация' });
    return { allowed: false };
  }
  const access = await accessResolver.resolveAccess(userId);
  req.viewerAccess = access;
  req.userRole = access.role;

  if (settingsOnly) {
    const globalEditor = access.dataScope === 'global'
      && accessResolver.hasActionPermission(access, PERMISSIONS.EDIT_CONTACTS);
    if (!globalEditor) {
      res.status(403).json({ error: 'Только platform editor может управлять настройками парсера' });
      return { allowed: false };
    }
    return { allowed: true, access };
  }

  if (!accessResolver.canEditContacts(access)) {
    res.status(403).json({ error: 'Недостаточно прав для парсера контактов' });
    return { allowed: false };
  }
  return { allowed: true, access };
}

async function loadOwnParserJob(req, jobId) {
  const accessResolver = require('../services/accessResolverService');
  const viewerId = req.user?.id || req.session?.userId;
  const job = await contactSiteParserService.getJob(jobId);
  return accessResolver.canViewParserJob(req.viewerAccess, job, viewerId) ? job : null;
}

router.get('/settings', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res, { settingsOnly: true })).allowed) return;
  try {
    const settings = await contactSiteParserService.getSettings();
    const defaults = contactSiteParserService.getDefaults();
    res.json({ success: true, settings, defaults });
  } catch (error) {
    logger.error('[ContactSiteParser] settings get error:', error);
    res.status(500).json({ error: 'Ошибка получения настроек парсера' });
  }
});

router.put('/settings', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res, { settingsOnly: true })).allowed) return;
  try {
    const actorId = req.user?.id || req.session?.userId || null;
    const settings = await contactSiteParserService.saveSettings(req.body || {}, actorId);
    const defaults = contactSiteParserService.getDefaults();
    res.json({ success: true, settings, defaults });
  } catch (error) {
    logger.error('[ContactSiteParser] settings save error:', error);
    res.status(500).json({ error: 'Ошибка сохранения настроек парсера' });
  }
});

router.get('/models', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res, { settingsOnly: true })).allowed) return;
  try {
    const models = await contactSiteParserService.listAvailableModels();
    const provider = String(req.query?.provider || '').trim().toLowerCase();
    const filtered = provider
      ? models.filter((item) => String(item.provider || '').toLowerCase() === provider)
      : models;
    res.json({ success: true, models: filtered });
  } catch (error) {
    logger.error('[ContactSiteParser] models error:', error);
    res.status(500).json({ error: 'Ошибка получения моделей' });
  }
});

router.post('/jobs', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;

  const rawIds = Array.isArray(req.body?.userIds)
    ? req.body.userIds
    : String(req.body?.ids || req.query?.ids || '')
      .split(',')
      .map((id) => id.trim());

  const userIds = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!userIds.length) {
    return res.status(400).json({ error: 'userIds обязателен' });
  }

  try {
    const actorId = req.user?.id || req.session?.userId || null;
    const accessResolver = require('../services/accessResolverService');
    const scopedIds = await accessResolver.filterContactIdsToScope(
      req.viewerAccess,
      userIds,
      actorId
    );
    if (!scopedIds.length) {
      return res.status(403).json({ error: 'Нет контактов в вашем скоупе для парсинга' });
    }
    const force = req.body?.force !== false;
    const run = await contactSiteParserService.startJobForUserIds(scopedIds, {
      requestedBy: actorId,
      force,
    });
    res.status(202).json({
      success: true,
      run,
      report_path: `/contacts-list/parser/report?run_id=${run.id}`,
      job: run,
    });
  } catch (error) {
    logger.error('[ContactSiteParser] start job error:', error);
    const status = errorStatus(error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка запуска парсера' : (error.message || 'Ошибка запуска парсера') });
  }
});

router.get('/jobs', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const accessResolver = require('../services/accessResolverService');
    const viewerId = req.user?.id || req.session?.userId;
    const jobs = await contactSiteParserService.listJobs({
      limit: parseInt(req.query.limit, 10) || 50,
      requestedBy: accessResolver.isPlatformEditor(req.viewerAccess) ? null : viewerId,
    });
    res.json({ success: true, jobs });
  } catch (error) {
    logger.error('[ContactSiteParser] jobs list error:', error);
    res.status(500).json({ error: 'Ошибка списка задач парсера' });
  }
});

router.get('/jobs/:id', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const job = await loadOwnParserJob(req, req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, job });
  } catch (error) {
    logger.error('[ContactSiteParser] job get error:', error);
    res.status(500).json({ error: 'Ошибка получения задачи парсера' });
  }
});

/** Прогон enrich_contact → propose (CRM не пишет). */
router.post('/propose-runs', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  const contactParsePropose = require('../services/contactParseProposeService');
  const rawIds = Array.isArray(req.body?.userIds)
    ? req.body.userIds
    : String(req.body?.ids || '').split(',').map((id) => id.trim());
  const userIds = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!userIds.length) return res.status(400).json({ error: 'userIds обязателен' });
  try {
    const actorId = req.user?.id || req.session?.userId || null;
    const accessResolver = require('../services/accessResolverService');
    const scopedIds = await accessResolver.filterContactIdsToScope(req.viewerAccess, userIds, actorId);
    if (!scopedIds.length) {
      return res.status(403).json({ error: 'Нет контактов в вашем скоупе' });
    }
    const run = await contactParsePropose.startRunForUserIds(scopedIds, {
      requestedBy: actorId,
      mode: req.body?.mode === 'ai' ? 'ai' : 'legacy',
    });
    res.status(202).json({ success: true, run });
  } catch (error) {
    logger.error('[ContactSiteParser] propose-run error:', error);
    const status = errorStatus(error);
    res.status(status).json({ error: error.message || 'Ошибка запуска propose' });
  }
});

router.get('/propose-runs', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const runs = await contactParsePropose.listRuns({ limit: parseInt(req.query.limit, 10) || 20 });
    res.json({ success: true, runs });
  } catch (error) {
    logger.error('[ContactSiteParser] propose-runs list error:', error);
    res.status(500).json({ error: 'Ошибка списка propose-run' });
  }
});

router.get('/propose-runs/:id', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const run = await contactParsePropose.getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    res.json({ success: true, run });
  } catch (error) {
    logger.error('[ContactSiteParser] propose-run get error:', error);
    res.status(500).json({ error: 'Ошибка получения propose-run' });
  }
});

router.post('/propose-runs/:id/cancel', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const run = await contactParsePropose.cancelRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Прогон не найден' });
    res.json({ success: true, run });
  } catch (error) {
    logger.error('[ContactSiteParser] propose-run cancel error:', error);
    res.status(500).json({ error: error.message || 'Ошибка остановки прогона' });
  }
});

router.delete('/propose-runs/:id', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const result = await contactParsePropose.deleteRun(req.params.id);
    if (!result.ok) {
      const status = result.error === 'not_found' ? 404 : 400;
      return res.status(status).json({ error: result.error || 'Не удалось удалить' });
    }
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error('[ContactSiteParser] propose-run delete error:', error);
    res.status(500).json({ error: error.message || 'Ошибка удаления прогона' });
  }
});

router.get('/proposals/metrics', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const metrics = await contactParsePropose.getMetrics();
    res.json({ success: true, metrics });
  } catch (error) {
    logger.error('[ContactSiteParser] proposals metrics error:', error);
    res.status(500).json({ error: 'Ошибка метрик proposals' });
  }
});

router.get('/proposals', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const data = await contactParsePropose.listProposals({
      runId: req.query.run_id || null,
      status: req.query.status !== undefined ? req.query.status : 'pending',
      userId: req.query.user_id || null,
      verdict: req.query.verdict || null,
      field: req.query.field || null,
      source: req.query.source || null,
      limit: parseInt(req.query.limit, 10) || 50,
      offset: parseInt(req.query.offset, 10) || 0,
    });
    res.json({ success: true, ...data });
  } catch (error) {
    logger.error('[ContactSiteParser] proposals list error:', error);
    res.status(500).json({ error: 'Ошибка списка proposals' });
  }
});

function proposalFilterFromBody(body = {}) {
  return {
    runId: body.run_id || body.runId || null,
    status: body.status !== undefined ? body.status : 'pending',
    userId: body.user_id || body.userId || null,
    verdict: body.verdict || null,
    field: body.field || null,
    source: body.source || null,
  };
}

async function resolveDecideIds(req, contactParsePropose) {
  const body = req.body || {};
  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  let ids = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];

  if (body.accept_all_matching || body.reject_all_matching || body.all_matching) {
    ids = await contactParsePropose.listProposalIds(proposalFilterFromBody(body));
  }
  if (!ids.length) return { ids: [], error: 'ids обязателен (или all_matching + фильтр)' };

  // scope: оставляем только proposals контактов в скоупе редактора
  const actorId = req.user?.id || req.session?.userId || null;
  const accessResolver = require('../services/accessResolverService');
  const { rows } = await require('../db').getQuery()(
    `SELECT id, user_id FROM contact_parse_proposals WHERE id = ANY($1::int[])`,
    [ids]
  );
  const byId = new Map(rows.map((r) => [Number(r.id), Number(r.user_id)]));
  const userIds = [...new Set([...byId.values()].filter((id) => id > 0))];
  const scopedUsers = new Set(
    await accessResolver.filterContactIdsToScope(req.viewerAccess, userIds, actorId)
  );
  const scopedIds = ids.filter((id) => scopedUsers.has(byId.get(id)));
  if (!scopedIds.length) return { ids: [], error: 'Нет proposals в вашем скоупе' };
  return { ids: scopedIds, actorId };
}

router.post('/proposals/accept', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const resolved = await resolveDecideIds(req, contactParsePropose);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const data = await contactParsePropose.decideProposals(resolved.ids, {
      action: 'accept',
      forceIdentity: Boolean(req.body?.force_identity || req.body?.forceIdentity),
      decidedBy: resolved.actorId,
    });
    res.json({ success: true, ...data });
  } catch (error) {
    logger.error('[ContactSiteParser] proposals accept error:', error);
    res.status(500).json({ error: error.message || 'Ошибка Accept' });
  }
});

router.post('/proposals/reject', requireAuth, requirePermission(PERMISSIONS.EDIT_CONTACTS), async (req, res) => {
  if (!(await ensureParserAccess(req, res)).allowed) return;
  try {
    const contactParsePropose = require('../services/contactParseProposeService');
    const resolved = await resolveDecideIds(req, contactParsePropose);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const data = await contactParsePropose.decideProposals(resolved.ids, {
      action: 'reject',
      decidedBy: resolved.actorId,
    });
    res.json({ success: true, ...data });
  } catch (error) {
    logger.error('[ContactSiteParser] proposals reject error:', error);
    res.status(500).json({ error: error.message || 'Ошибка Reject' });
  }
});

module.exports = router;
