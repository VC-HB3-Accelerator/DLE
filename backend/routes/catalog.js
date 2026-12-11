/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const express = require('express');
const catalogFilters = require('../services/catalogFiltersService');
const catalogAttrProfiles = require('../services/catalogAttrProfilesService');
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { hasPermission, PERMISSIONS } = require('/app/shared/permissions');
const db = require('../db');
const { normalizeQueryForCache } = require('../utils/cacheKeyUtils');
const { errorStatus } = require('../utils/publicError');
const feedCache = require('../services/feedCacheService');

const router = express.Router();

const DEAL_KEY = 'Сделка';

// Мутации admin-каталога сбрасывают feed/catalog кэш.
router.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        feedCache.invalidateFeedCaches('catalog_mutation').catch(() => {});
      }
    });
  }
  next();
});

function parseBool(v) {
  return v === '1' || v === 'true' || v === true || v === 'yes';
}

async function userIsEditor(req) {
  const userId = req.session?.userId || null;
  if (!userId) return false;
  try {
    const { rows } = await db.getQuery()(
      `SELECT role FROM users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const role = rows[0]?.role || 'user';
    return hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS);
  } catch {
    return false;
  }
}

/** Публичные фильтры: разделы + значения по ключам раздела */
router.get('/filters', async (req, res) => {
  try {
    const facets = normalizeQueryForCache(req.query, {
      omit: ['only_used', 'scope', 'q'],
      sectionAlias: true,
    });
    const onlyUsed = parseBool(req.query.only_used);
    const scope = ['store', 'blog', 'both'].includes(String(req.query.scope || ''))
      ? String(req.query.scope)
      : 'both';
    const key = feedCache.canonicalCatalogKey([scope, onlyUsed, facets]);
    const body = await feedCache.getCachedJson(feedCache.NS.CATALOG_FILTERS, key, async () => {
      const data = await catalogFilters.getLinkedFiltersPayload({ facets, onlyUsed, scope });
      return JSON.stringify({ success: true, ...data });
    });
    res.type('application/json').send(body);
  } catch (error) {
    logger.error('[catalog] filters error:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

function availableBody(scope, facets) {
  const normalizedFacets = normalizeQueryForCache(facets, { sectionAlias: true });
  const key = feedCache.canonicalCatalogKey([scope, normalizedFacets]);
  return feedCache.getCachedJson(feedCache.NS.CATALOG_AVAILABLE, key, async () => {
    const data = await catalogFilters.getAvailableFilterValues({ facets: normalizedFacets, scope });
    return JSON.stringify({ success: true, ...data });
  });
}

/* Сводка обновилась: каскад считается заново; общие шаги (раздел, раздел · Сделка) — заранее */
catalogAttrProfiles.onRefreshed(async () => {
  await feedCache.invalidateFeedCaches('catalog_profiles_refreshed');
  const sections = await catalogFilters.listSections({ activeOnly: true });
  for (const s of sections) {
    if (!s.filter_keys?.length) continue;
    const top = JSON.parse(await availableBody('blog', { section: s.slug }));
    for (const deal of top.values?.[DEAL_KEY] || []) {
      await availableBody('blog', { section: s.slug, [DEAL_KEY]: deal });
    }
  }
});

/** Каскад ленты: значения шагов, по которым есть видимые объявления при текущем выборе */
router.get('/filters/available', async (req, res) => {
  try {
    const facets = normalizeQueryForCache(req.query, {
      omit: ['scope'],
      sectionAlias: true,
    });
    const scope = ['store', 'blog', 'both'].includes(String(req.query.scope || ''))
      ? String(req.query.scope)
      : 'blog';
    const body = await availableBody(scope, facets);
    res.type('application/json').send(body);
  } catch (error) {
    logger.error('[catalog] filters available error:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

/** Стартовый экран ленты: карусели разделов и типов со счётчиками */
router.get('/feed-carousels', async (req, res) => {
  try {
    const typeSection = String(req.query.section || '').trim();
    const sectionsOnly = parseBool(req.query.sections_only);
    let cacheKey = 'blog:full';
    if (sectionsOnly) cacheKey = 'blog:sections';
    else if (typeSection) cacheKey = `blog:types:${typeSection}`;
    const body = await feedCache.getCachedJson(
      feedCache.NS.CATALOG_CAROUSELS,
      feedCache.canonicalCatalogKey([cacheKey]),
      async () => {
        const data = await catalogFilters.getFeedCarousels({
          sectionsOnly,
          typeSection: typeSection || null,
        });
        return JSON.stringify({ success: true, ...data });
      }
    );
    res.type('application/json').send(body);
  } catch (error) {
    logger.error('[catalog] feed carousels error:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.get('/sections', async (req, res) => {
  try {
    const activeOnly = !parseBool(req.query.all);
    const sections = await catalogFilters.listSections({ activeOnly });
    res.json({ success: true, sections });
  } catch (error) {
    logger.error('[catalog] sections list:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.get('/admin/taxonomy', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const data = await catalogFilters.getAdminTaxonomy();
    res.json({ success: true, ...data });
  } catch (error) {
    logger.error('[catalog] admin taxonomy get:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.get('/admin/brand-requests', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const requests = await catalogFilters.listBrandRequests();
    res.json({ success: true, requests });
  } catch (error) {
    logger.error('[catalog] brand requests list:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.post('/admin/brand-requests/approve', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const result = await catalogFilters.approveBrandRequest(req.body || {});
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error('[catalog] brand request approve:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.post('/admin/brand-requests/reject', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const result = await catalogFilters.rejectBrandRequest(req.body || {});
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error('[catalog] brand request reject:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.post('/admin/sections', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const section = await catalogFilters.createSection(req.body || {});
    const data = await catalogFilters.getAdminTaxonomy();
    res.json({ success: true, section, ...data });
  } catch (error) {
    logger.error('[catalog] create section:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.put('/admin/sections/:id', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const section = await catalogFilters.updateSection(req.params.id, req.body || {});
    const data = await catalogFilters.getAdminTaxonomy();
    res.json({ success: true, section, ...data });
  } catch (error) {
    logger.error('[catalog] update section:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

router.delete('/admin/sections/:id', requireAuth, async (req, res) => {
  try {
    if (!(await userIsEditor(req))) {
      return res.status(403).json({ success: false, error: 'Нет прав' });
    }
    const result = await catalogFilters.deleteSection(req.params.id, {
      hard: parseBool(req.query.hard),
    });
    const data = await catalogFilters.getAdminTaxonomy();
    res.json({ success: true, ...result, ...data });
  } catch (error) {
    logger.error('[catalog] delete section:', error);
    const status = errorStatus(error);
    res.status(status).json({ success: false, error: status >= 500 ? 'Ошибка каталога' : error.message });
  }
});

module.exports = router;
