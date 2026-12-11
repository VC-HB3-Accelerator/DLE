/**
 * API интеграции: /api/settings/integrations — ключи внешних сервисов (только «Управление настройками»).
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const service = require('../services/apiIntegrationsService');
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

const handle = (where, fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) console.error(`[apiIntegrations] ${where}:`, error);
    res.status(status).json({ error: status >= 500 ? 'Ошибка сервера' : error.message });
  }
};

router.get('/', handle('list', () => service.list()));
router.post('/', handle('create', (req) => service.create(req.body, req.session?.userId)));
router.put('/:id', handle('update', (req) => service.update(req.params.id, req.body, req.session?.userId)));
router.delete('/:id', handle('delete', (req) => service.remove(req.params.id)));
router.post('/:id/test', handle('test', (req) => service.test(req.params.id)));

module.exports = router;
