/**
 * Ключ публикации новостей: /api/settings/publish-token
 * Выпуск и отзыв — только вошедший редактор. Сам ключ этим маршрутом не принимается.
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const service = require('../services/sitePublishTokenService');
const { errorStatus } = require('../utils/publicError');

function loadPermissions() {
  try {
    return require('/app/shared/permissions');
  } catch (_) {
    return require('../../shared/permissions');
  }
}
const { PERMISSIONS } = loadPermissions();

router.use(requireAuth, requirePermission(PERMISSIONS.MANAGE_SETTINGS));

router.use((req, res, next) => {
  if (req.sitePublishAuth || req.session?.authType === 'site_publish_token') {
    return res.status(403).json({ error: 'Ключ публикации не управляет ключами' });
  }
  next();
});

router.get('/', async (req, res) => {
  try {
    const row = await service.getActiveForUser(req.session.userId);
    res.json({
      filled: Boolean(row),
      mask: row?.token_mask || '',
      created_at: row?.created_at || null,
      last_used_at: row?.last_used_at || null,
    });
  } catch (error) {
    const status = errorStatus(error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const issued = await service.issue(req.session.userId);
    res.json({
      filled: true,
      token: issued.token,
      mask: issued.record.token_mask,
      created_at: issued.record.created_at,
    });
  } catch (error) {
    const status = errorStatus(error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
});

router.delete('/', async (req, res) => {
  try {
    const result = await service.revoke(req.session.userId);
    res.json({ filled: false, mask: '', revoked: result.revoked });
  } catch (error) {
    const status = errorStatus(error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
});

module.exports = router;
