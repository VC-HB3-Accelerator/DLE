/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Приём обновлений с hub HB3: /api/updates/*
 */

const express = require('express');
const fs = require('fs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { PERMISSIONS } = require('../shared/permissions');
const updatesService = require('../services/updatesService');
const updatesApplyService = require('../services/updatesApplyService');
const updatesHubSettingsService = require('../services/updatesHubSettingsService');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');

/** Защита hub RPC от перебора authorize (ТЗ §7). */
const authorizeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.UPDATES_AUTHORIZE_RATE_LIMIT || 60),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many authorize requests' },
  keyGenerator: (req) => {
    const dle = String(req.body?.dleContract || '').trim().toLowerCase();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return dle ? `${ip}:${dle}` : ip;
  },
});

function clientErrorMessage(error) {
  const status = errorStatus(error);
  if (status === 403) return 'Not entitled to updates';
  if (status === 400 && error.code === 'invalid_dle') return 'Invalid dleContract';
  return error.message || 'Request failed';
}

/**
 * Сессия пользователя ИЛИ сервисный токен из БД (hub_service_token).
 */
async function requireAuthOrHubToken(req, res, next) {
  try {
    const auth = req.get('authorization') || '';
    if (auth.startsWith('Bearer ')) {
      const token = auth.slice(7).trim();
      if (token) {
        const settings = await updatesHubSettingsService.getSettings();
        if (settings.hub_service_token) {
          const a = Buffer.from(token, 'utf8');
          const b = Buffer.from(String(settings.hub_service_token), 'utf8');
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
            req.hubServiceAuth = true;
            return next();
          }
        }
      }
    }
    return requireAuth(req, res, next);
  } catch {
    return requireAuth(req, res, next);
  }
}

async function loadLatestRelease() {
  const hub = await updatesApplyService.getHubBase();
  const release = hub
    ? await updatesApplyService.fetchHubLatest()
    : await updatesService.getLatestRelease();
  return { release, source: hub ? 'hub' : 'local' };
}

function publicRelease(release) {
  if (!release) return null;
  return {
    version: release.version,
    changelog: release.changelog,
    publishedAt: release.published_at,
  };
}

router.get('/public', async (req, res) => {
  try {
    const status = await updatesService.getInstanceStatus();
    const { release } = await loadLatestRelease();
    return res.json({
      success: true,
      data: {
        currentVersion: status.currentVersion || null,
        latestVersion: release?.version || null,
        publishedAt: release?.published_at || null,
        changelog: release?.changelog || null,
      },
    });
  } catch (error) {
    logger.error('[updates] public:', error.message);
    return res.status(500).json({ success: false, error: 'Failed to load public update data' });
  }
});

router.get('/latest', async (req, res) => {
  try {
    const { release } = await loadLatestRelease();
    if (!release) return res.status(404).json({ success: false, error: 'No published updates' });
    return res.json({ success: true, data: publicRelease(release) });
  } catch (error) {
    logger.error('[updates] latest:', error.message);
    return res.status(500).json({ success: false, error: 'Failed to load latest update' });
  }
});

router.get('/status', async (req, res) => {
  try {
    const data = await updatesService.getInstanceStatus();
    const { release } = await loadLatestRelease();
    return res.json({
      success: true,
      data: {
        currentVersion: data.currentVersion || null,
        latestVersion: release?.version || null,
        updateAvailable: Boolean(
          data.currentVersion && release?.version && release.version !== data.currentVersion
        ),
      },
    });
  } catch (error) {
    logger.error('[updates] status:', error.message);
    return res.status(500).json({ success: false, error: 'Failed to read instance version' });
  }
});

router.get(
  '/admin/status',
  requireAuth,
  requirePermission(PERMISSIONS.MANAGE_SETTINGS),
  async (req, res) => {
    try {
      const data = await updatesService.getInstanceStatus();
      const hub = await updatesApplyService.getHubBase();
      const { release } = await loadLatestRelease();
      data.latestVersion = release?.version || null;
      data.minFrom = release?.min_from || null;
      data.updateAvailable = Boolean(
        data.currentVersion && release?.version && release.version !== data.currentVersion
      );
      data.hubUrl = hub || null;
      data.appRootReady = await updatesApplyService.isAppRootReady();
      return res.json({ success: true, data });
    } catch (error) {
      logger.error('[updates] admin status:', error.message);
      return res.status(500).json({ success: false, error: 'Failed to read instance version' });
    }
  }
);

router.get(
  '/admin/latest',
  requireAuth,
  requirePermission(PERMISSIONS.MANAGE_SETTINGS),
  async (req, res) => {
    try {
      const { release, source } = await loadLatestRelease();
      if (!release) return res.status(404).json({ success: false, error: 'No published updates' });
      return res.json({
        success: true,
        data: {
          version: release.version,
          minFrom: release.min_from,
          changelog: release.changelog,
          packSha256: release.pack_sha256,
          packSizeBytes: release.pack_size_bytes,
          publishedAt: release.published_at,
          source,
        },
      });
    } catch (error) {
      logger.error('[updates] admin latest:', error.message);
      return res.status(500).json({ success: false, error: 'Failed to load latest update' });
    }
  }
);

router.post('/authorize', authorizeLimiter, requireAuthOrHubToken, async (req, res) => {
  const requestId = req.get('x-request-id') || crypto.randomUUID();
  try {
    const { dleContract, fromVersion } = req.body || {};
    const walletAddress = req.hubServiceAuth
      ? null
      : (req.session?.address || req.session?.walletAddress || null);
    const data = await updatesService.authorizeDownload({
      dleContract,
      userId: req.hubServiceAuth ? null : (req.session?.userId || null),
      walletAddress,
      req,
      requestId,
    });
    logger.info(
      `[updates] authorize ok hubService=${Boolean(req.hubServiceAuth)} `
      + `user=${req.session?.userId || '-'} dle=${dleContract} from=${fromVersion || '?'} `
      + `requestId=${requestId}`
    );
    res.setHeader('X-Request-Id', requestId);
    return res.json({ success: true, data });
  } catch (error) {
    const status = errorStatus(error);
    logger.warn(
      `[updates] authorize denied: ${error.message} code=${error.code || '-'} requestId=${requestId}`
    );
    res.setHeader('X-Request-Id', requestId);
    return res.status(status).json({
      success: false,
      error: clientErrorMessage(error),
    });
  }
});

router.get('/download/:token', async (req, res) => {
  try {
    const file = await updatesService.consumeDownloadToken(req.params.token);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    if (file.sha256) {
      res.setHeader('X-Pack-Sha256', file.sha256);
    }
    if (file.sizeBytes != null) {
      res.setHeader('X-Pack-Size', String(file.sizeBytes));
    }
    res.setHeader('X-Pack-Version', file.version);
    return fs.createReadStream(file.filePath).pipe(res);
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) logger.error('[updates] download failed:', error);
    else logger.warn(`[updates] download denied: ${error.message}`);
    return res.status(status).json({ success: false, error: publicErrorMessage(error, 'Ошибка скачивания обновления', status) });
  }
});

router.post('/apply-here', requireAuth, requirePermission(PERMISSIONS.MANAGE_SETTINGS), async (req, res) => {
  try {
    const { dleContract, fromVersion } = req.body || {};
    const walletAddress = req.session?.address || req.session?.walletAddress || null;
    const job = await updatesApplyService.startApplyHere({
      dleContract,
      fromVersion,
      walletAddress,
      userId: req.session?.userId || null,
      req,
    });
    return res.status(202).json({ success: true, data: job });
  } catch (error) {
    const status = errorStatus(error);
    logger.warn(`[updates] apply-here: ${error.message}`);
    return res.status(status).json({
      success: false,
      error: clientErrorMessage(error),
    });
  }
});

router.get('/apply-here/:jobId', requireAuth, requirePermission(PERMISSIONS.MANAGE_SETTINGS), async (req, res) => {
  try {
    const job = await updatesApplyService.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    return res.json({ success: true, data: job });
  } catch (error) {
    logger.warn(`[updates] apply status: ${error.message}`);
    return res.status(503).json({ success: false, error: 'Update service unavailable' });
  }
});

module.exports = router;
