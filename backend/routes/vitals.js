/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 *
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

/**
 * Приём Web Vitals из браузера (frontend/src/utils/webVitals.js, sendBeacon).
 * Публичный, без сессии; только whitelisted поля, без IP и user-agent.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const logger = require('../utils/logger');
const { LISTINGS_PATH } = require('../utils/listingsPath');

const router = express.Router();

const METRIC_MAX = { LCP: 120000, FCP: 120000, TTFB: 120000, INP: 60000, CLS: 50 };
const RATINGS = new Set(['good', 'needs-improvement', 'poor']);
const DEVICES = new Set(['mobile', 'desktop']);
const NAV_TYPES = new Set(['navigate', 'reload', 'back-forward', 'back-forward-cache', 'prerender', 'restore']);
const CONNECTIONS = new Set(['slow-2g', '2g', '3g', '4g']);
const MAX_METRICS = 10;
const RETENTION_SQL = `DELETE FROM web_vitals WHERE created_at < now() - interval '90 days'`;
const RETENTION_CHANCE = 0.01;

const vitalsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

function pageKind(path) {
  if (path === '/') return 'home';
  if (path === LISTINGS_PATH) return 'blog';
  if (path.startsWith(`${LISTINGS_PATH}/`)) return 'card';
  if (path.startsWith('/content/published')) return 'docs';
  const first = path.split('/')[1] || '';
  return /^[a-z0-9-]{1,32}$/.test(first) ? first : 'other';
}

function normalizePath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return null;
  const path = raw.split(/[?#]/)[0].slice(0, 300);
  return path || '/';
}

router.post('/', vitalsLimiter, async (req, res) => {
  try {
    const { page, device, connection, metrics } = req.body || {};
    const path = normalizePath(page);
    if (!path || !DEVICES.has(device) || !Array.isArray(metrics)) {
      return res.status(204).end();
    }
    const conn = CONNECTIONS.has(connection) ? connection : null;
    const kind = pageKind(path);

    const rows = [];
    for (const m of metrics.slice(0, MAX_METRICS)) {
      const max = METRIC_MAX[m?.name];
      const value = Number(m?.value);
      if (!max || !Number.isFinite(value) || value < 0 || value > max) continue;
      rows.push([
        m.name,
        value,
        RATINGS.has(m.rating) ? m.rating : null,
        kind,
        path,
        device,
        conn,
        NAV_TYPES.has(m.nav) ? m.nav : null,
      ]);
    }
    if (!rows.length) return res.status(204).end();

    const params = [];
    const values = rows.map((row) => {
      const base = params.length;
      params.push(...row);
      return `(${row.map((_, i) => `$${base + i + 1}`).join(', ')})`;
    });
    await db.getQuery()(
      `INSERT INTO web_vitals (metric, value, rating, page_kind, page_path, device, connection, navigation_type)
       VALUES ${values.join(', ')}`,
      params
    );

    if (Math.random() < RETENTION_CHANCE) {
      db.getQuery()(RETENTION_SQL).catch((err) => logger.warn('[vitals] retention:', err.message));
    }
    res.status(204).end();
  } catch (error) {
    logger.warn('[vitals] insert failed:', error.message);
    res.status(204).end();
  }
});

module.exports = router;
