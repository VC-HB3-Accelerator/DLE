/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Входящие аудиозвонки гость/пользователь → редактор.
 * SoT: ТЗ/новые/TZ_GUEST_EDITOR_AUDIO_INBOUND.ru.md §13.3
 */

const express = require('express');
const multer = require('multer');
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { loadViewerAccess } = require('../middleware/permissions');
const accessResolver = require('../services/accessResolverService');
const inbound = require('../services/inboundCallService');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');

const router = express.Router();

const recordingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 }
});

function sendError(res, error) {
  const status = errorStatus(error);
  if (status >= 500) logger.error('[inbound-calls]', error);
  res.status(status).json({
    success: false,
    error: publicErrorMessage(error, 'Ошибка звонка', status),
    code: error.code || null
  });
}

async function requireEditor(req, res, next) {
  try {
    const access = await loadViewerAccess(req);
    if (!access || !accessResolver.isPlatformEditor(access)) {
      return res.status(403).json({ success: false, error: 'Доступ только для редакторов', code: 'EDITOR_ONLY' });
    }
    req.viewerAccess = access;
    next();
  } catch (error) {
    sendError(res, error);
  }
}

function requireCaller(req, res, next) {
  const caller = inbound.callerFromReq(req);
  if (!caller) {
    return res.status(400).json({ success: false, error: 'Нет сессии звонящего', code: 'CALLER_REQUIRED' });
  }
  req.inboundCaller = caller;
  next();
}

function editorId(req) {
  return Number(req.session.userId);
}

function sameOriginSourceUrl(req) {
  const raw = String(req.body?.sourceUrl || '').trim();
  if (!raw || raw.length > 2048) return null;
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim() || 'https';
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (!host) return null;
  try {
    const base = `${proto}://${host}`;
    const url = new URL(raw, base);
    if (url.host !== host) return null;
    url.hash = '';
    return url.toString();
  } catch (_) {
    return null;
  }
}

// --- редактор (статические пути — раньше /:id) ----------------------------

router.get('/me', async (req, res) => {
  try {
    const userId = Number(req.session?.userId);
    if (!userId) return res.json({ success: true, data: { editor: false, in_pool: false } });
    const access = await loadViewerAccess(req);
    const editor = Boolean(access && accessResolver.isPlatformEditor(access));
    const pool = editor ? await inbound.getPoolUserIds() : [];
    res.json({ success: true, data: { editor, in_pool: pool.includes(userId) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/incoming', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.incomingFor(editorId(req)) });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/recording-allowed', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.recordingAllowed() });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/settings', requireAuth, requireEditor, async (req, res) => {
  try {
    const [settings, editors, lines] = await Promise.all([
      inbound.getSettings(),
      inbound.listEditors(),
      inbound.poolStates()
    ]);
    res.json({ success: true, data: { ...settings, editors, lines } });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/settings', requireAuth, requireEditor, async (req, res) => {
  try {
    const data = await inbound.saveSettings({ poolUserIds: req.body?.pool_user_ids }, editorId(req));
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/unseen-count', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: { count: await inbound.unseenCount() } });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/seen', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.markAllSeen() });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/delete', requireAuth, requireEditor, async (req, res) => {
  try {
    const data = await inbound.deleteCalls(req.body?.ids);
    logger.info('[inbound-calls] deleted', { by: editorId(req), count: data.deleted.length });
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/', requireAuth, requireEditor, async (req, res) => {
  try {
    const data = await inbound.listJournal({
      limit: req.query.limit,
      offset: req.query.offset,
      outcome: req.query.outcome ? String(req.query.outcome) : null,
      answeredBy: req.query.answered_by ? Number(req.query.answered_by) : null
    });
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

// --- звонящий -----------------------------------------------------------------

router.post('/', requireCaller, async (req, res) => {
  try {
    if (req.body?.noMic === true) {
      logger.warn('[inbound-calls] no_mic', {
        reason: String(req.body?.micError || '').slice(0, 40) || null,
        ua: String(req.get('user-agent') || '').slice(0, 200)
      });
    }
    const call = await inbound.startCall({
      caller: req.inboundCaller,
      ip: req.ip || null,
      pageId: req.body?.pageId,
      sourceUrl: sameOriginSourceUrl(req),
      noMic: req.body?.noMic === true
    });
    res.json({ success: true, data: call });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:id', requireCaller, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.getCallForCaller(req.params.id, req.inboundCaller) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/cancel', requireCaller, async (req, res) => {
  try {
    const data = await inbound.cancelByCaller(req.params.id, req.inboundCaller, req.body?.reason);
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/handoff-ai', requireCaller, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.markHandoffAi(req.params.id, req.inboundCaller) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/contact', requireCaller, async (req, res) => {
  try {
    const data = await inbound.leaveContact(req.params.id, req.inboundCaller, {
      phone: req.body?.phone
    });
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:id/token', async (req, res) => {
  try {
    const userId = Number(req.session?.userId);
    let data;
    if (userId && String(req.query.as || '') === 'editor') {
      const access = await loadViewerAccess(req);
      if (!access || !accessResolver.isPlatformEditor(access)) {
        return res.status(403).json({ success: false, error: 'Доступ только для редакторов', code: 'EDITOR_ONLY' });
      }
      data = await inbound.livekitToken(req.params.id, { editorId: userId });
    } else {
      const caller = inbound.callerFromReq(req);
      if (!caller) return res.status(400).json({ success: false, error: 'Нет сессии звонящего', code: 'CALLER_REQUIRED' });
      data = await inbound.livekitToken(req.params.id, { caller });
    }
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

// --- редактор: действия по звонку -----------------------------------------

router.post('/:id/accept', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.accept(req.params.id, editorId(req)) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/decline', requireAuth, requireEditor, async (req, res) => {
  try {
    res.json({ success: true, data: await inbound.decline(req.params.id, editorId(req)) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/hangup', requireAuth, requireEditor, async (req, res) => {
  try {
    const data = await inbound.hangupByEditor(req.params.id, editorId(req), req.body?.reason);
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/recording-skipped', requireAuth, requireEditor, async (req, res) => {
  try {
    await inbound.markRecordingSkipped(req.params.id, editorId(req));
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/recording', requireAuth, requireEditor, recordingUpload.single('file'), async (req, res) => {
  try {
    const final = String(req.body?.final || '') === '1';
    const offset = Number(req.body?.offset) || 0;
    const data = await inbound.saveRecording(req.params.id, editorId(req), req.file, { final, offset });
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:id/recording', requireAuth, requireEditor, async (req, res) => {
  try {
    const file = await inbound.recordingFile(req.params.id);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${file.name}"`);
    res.sendFile(file.path, { acceptRanges: true });
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = router;
