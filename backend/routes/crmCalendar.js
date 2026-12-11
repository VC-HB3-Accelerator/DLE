/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const express = require('express');
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { PERMISSIONS } = require('../shared/permissions');
const crmCalendarEventService = require('../services/crmCalendarEventService');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');

const router = express.Router();

function sendError(res, error) {
  const status = errorStatus(error);
  if (status >= 500) logger.error('[crm-calendar]', error);
  res.status(status).json({
    success: false,
    error: publicErrorMessage(error, 'Ошибка календаря', status),
    code: error.code || null,
  });
}

function actorId(req) {
  return req.user?.id || req.session?.userId || null;
}

router.get(
  '/events',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const events = await crmCalendarEventService.listEvents(actorId(req), {
        from: req.query.from,
        to: req.query.to,
        contactId: req.query.contactId,
      });
      res.json({ success: true, events });
    } catch (error) {
      sendError(res, error);
    }
  }
);

router.get(
  '/agenda-contacts',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const items = await crmCalendarEventService.listAgendaContacts(actorId(req), {
        from: req.query.from,
        to: req.query.to,
      });
      res.json({ success: true, items });
    } catch (error) {
      sendError(res, error);
    }
  }
);

router.get(
  '/upcoming-reminders',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const items = await crmCalendarEventService.listUpcomingReminders(actorId(req), {
        from: req.query.from,
        to: req.query.to,
      });
      res.json({ success: true, items });
    } catch (error) {
      sendError(res, error);
    }
  }
);

router.post(
  '/events',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const event = await crmCalendarEventService.createEvent(actorId(req), req.body || {});
      res.json({ success: true, event });
    } catch (error) {
      sendError(res, error);
    }
  }
);

router.put(
  '/events/:id',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const event = await crmCalendarEventService.updateEvent(
        actorId(req),
        req.params.id,
        req.body || {}
      );
      res.json({ success: true, event });
    } catch (error) {
      sendError(res, error);
    }
  }
);

router.delete(
  '/events/:id',
  requireAuth,
  requirePermission(PERMISSIONS.VIEW_CONTACTS),
  async (req, res) => {
    try {
      const result = await crmCalendarEventService.deleteEvent(actorId(req), req.params.id);
      res.json({ success: true, ...result });
    } catch (error) {
      sendError(res, error);
    }
  }
);

module.exports = router;
