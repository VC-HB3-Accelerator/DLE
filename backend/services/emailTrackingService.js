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

const crypto = require('crypto');
const db = require('../db');
const logger = require('../utils/logger');
const { sanitizeHttpUrl } = require('../utils/broadcastEmailCompose');

const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAPAAAAAAAAAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
  'base64'
);

let cachedBaseUrl = null;
let cacheExpiresAt = 0;
let clickSchemaReady = false;

async function ensureClickSchema() {
  if (clickSchemaReady) return;
  await db.getQuery()(`
    ALTER TABLE broadcast_email_tracking
      ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS first_clicked_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS last_clicked_at TIMESTAMPTZ
  `);
  clickSchemaReady = true;
}

async function getPublicBaseUrl() {
  const now = Date.now();
  if (cachedBaseUrl && cacheExpiresAt > now) {
    return cachedBaseUrl;
  }

  try {
    const encryptedDb = require('./encryptedDatabaseService');
    const settings = await encryptedDb.getData('vds_settings', {}, 1);
    const domain = settings?.[0]?.domain ? String(settings[0].domain).trim() : '';
    if (domain) {
      cachedBaseUrl = `https://${domain.replace(/^https?:\/\//i, '').replace(/\/$/, '')}`;
      cacheExpiresAt = now + 60_000;
      return cachedBaseUrl;
    }
  } catch (error) {
    logger.warn('[EmailTracking] Failed to resolve BASE_URL from vds_settings:', error.message);
  }

  const fallback = process.env.BASE_URL || process.env.PUBLIC_URL || 'http://localhost:8000';
  cachedBaseUrl = String(fallback).replace(/\/$/, '');
  cacheExpiresAt = now + 60_000;
  return cachedBaseUrl;
}

function buildClickTrackingUrl(baseUrl, token, targetUrl) {
  const resolvedBaseUrl = String(baseUrl || '').replace(/\/$/, '');
  const safeToken = encodeURIComponent(String(token || '').trim());
  return `${resolvedBaseUrl}/api/email/track/click/${safeToken}?u=${encodeURIComponent(targetUrl)}`;
}

function buildHtmlEmailBody(text, trackingToken, baseUrl, options = {}) {
  const {
    composeEmailHtml
  } = require('../utils/broadcastEmailCompose');

  const resolvedBaseUrl = String(baseUrl || '').replace(/\/$/, '');
  const token = String(trackingToken || '').trim();
  const pixelUrl = token
    ? `${resolvedBaseUrl}/api/email/track/${token}.gif`
    : null;
  const wrapHref = token
    ? (url) => buildClickTrackingUrl(resolvedBaseUrl, token, url)
    : null;

  return composeEmailHtml({
    plainText: text,
    legalFooter: options.legalFooter || '',
    trackingPixelUrl: pixelUrl,
    wrapHref
  });
}

async function createTracking({ campaignId, recipientUserId, recipientEmail = null }) {
  await ensureClickSchema();
  const token = crypto.randomBytes(24).toString('hex');

  const { rows } = await db.getQuery()(
    `INSERT INTO broadcast_email_tracking (
      token,
      campaign_id,
      recipient_user_id,
      recipient_email
    ) VALUES ($1, $2, $3, $4)
    ON CONFLICT (campaign_id, recipient_user_id)
    DO UPDATE SET
      recipient_email = COALESCE(EXCLUDED.recipient_email, broadcast_email_tracking.recipient_email)
    RETURNING token`,
    [token, campaignId, recipientUserId, recipientEmail]
  );

  return rows[0].token;
}

async function recordOpen(rawToken, metadata = {}) {
  void metadata;
  const token = String(rawToken || '').replace(/\.gif$/i, '').trim();
  if (!token) {
    return null;
  }

  const { rows } = await db.getQuery()(
    `UPDATE broadcast_email_tracking
     SET
       open_count = open_count + 1,
       first_opened_at = COALESCE(first_opened_at, NOW()),
       last_opened_at = NOW()
     WHERE token = $1
     RETURNING id, campaign_id, recipient_user_id, open_count, first_opened_at`,
    [token]
  );

  const row = rows[0] || null;
  if (row?.recipient_user_id && Number(row.open_count) === 1) {
    try {
      const broadcastDeliveryTagService = require('./broadcastDeliveryTagService');
      await broadcastDeliveryTagService.applyOpenedDeliveryTag(row.recipient_user_id);
    } catch (err) {
      logger.warn(`[EmailTracking] opened tag user=${row.recipient_user_id}: ${err.message}`);
    }
  }
  return row;
}

/**
 * Фиксирует клик и возвращает безопасный URL для 302.
 * @returns {Promise<{ redirectUrl: string, row: object }|null>}
 */
async function recordClick(rawToken, rawTargetUrl, metadata = {}) {
  void metadata;
  await ensureClickSchema();
  const token = String(rawToken || '').trim();
  const redirectUrl = sanitizeHttpUrl(rawTargetUrl);
  if (!token || !redirectUrl) {
    return null;
  }

  const { rows } = await db.getQuery()(
    `UPDATE broadcast_email_tracking
     SET
       click_count = click_count + 1,
       first_clicked_at = COALESCE(first_clicked_at, NOW()),
       last_clicked_at = NOW()
     WHERE token = $1
     RETURNING id, campaign_id, recipient_user_id, click_count, first_clicked_at`,
    [token]
  );

  if (!rows[0]) {
    return null;
  }

  const row = rows[0];
  if (row.recipient_user_id && Number(row.click_count) === 1) {
    try {
      const broadcastDeliveryTagService = require('./broadcastDeliveryTagService');
      await broadcastDeliveryTagService.applyClickedDeliveryTag(row.recipient_user_id);
    } catch (err) {
      logger.warn(`[EmailTracking] clicked tag user=${row.recipient_user_id}: ${err.message}`);
    }
  }

  return { redirectUrl, row };
}

function mapEngagementStats(stats = {}) {
  const tracked = Number(stats.tracked_emails || 0);
  const opened = Number(stats.opened_emails || 0);
  const clicked = Number(stats.clicked_emails || 0);
  return {
    trackedEmails: tracked,
    openedEmails: opened,
    totalOpens: Number(stats.total_opens || 0),
    openRate: tracked > 0 ? Math.round((opened / tracked) * 100) : 0,
    clickedEmails: clicked,
    totalClicks: Number(stats.total_clicks || 0),
    // Кликабельность = CTOR (клики / открывшие), не CTR от доставленных
    clickRate: opened > 0 ? Math.round((clicked / opened) * 100) : 0
  };
}

/** Только доставленные email (delivery.status = sent): без bounce/error и без «висящих» токенов. */
const DELIVERED_TRACKING_JOIN = `
  INNER JOIN broadcast_deliveries bd
    ON bd.campaign_id = t.campaign_id
   AND bd.recipient_user_id = t.recipient_user_id
   AND bd.status = 'sent'`;

async function getOpenStats({ senderId = null, recipientIds = null, campaignIds = null } = {}) {
  await ensureClickSchema();
  const recipIds = Array.isArray(recipientIds)
    ? [...new Set(recipientIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const campIds = Array.isArray(campaignIds)
    ? [...new Set(campaignIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const { rows } = await db.getQuery()(
    `SELECT
      COUNT(*)::int AS tracked_emails,
      COUNT(*) FILTER (WHERE t.open_count > 0)::int AS opened_emails,
      COALESCE(SUM(t.open_count), 0)::int AS total_opens,
      COUNT(*) FILTER (WHERE t.click_count > 0)::int AS clicked_emails,
      COALESCE(SUM(t.click_count), 0)::int AS total_clicks
    FROM broadcast_email_tracking t
    ${DELIVERED_TRACKING_JOIN}
    WHERE ($1::int IS NULL OR EXISTS (
      SELECT 1 FROM broadcast_campaigns c
      WHERE c.id = t.campaign_id AND c.sender_id = $1::int
    ))
      AND (cardinality($2::int[]) = 0 OR t.campaign_id = ANY($2::int[]))
      AND (cardinality($3::int[]) = 0 OR t.recipient_user_id = ANY($3::int[]))`,
    [senderId == null ? null : Number(senderId), campIds, recipIds]
  );

  return mapEngagementStats(rows[0]);
}

async function getOpenStatsByCampaign(campaignId) {
  await ensureClickSchema();
  const { rows } = await db.getQuery()(
    `SELECT
      COUNT(*)::int AS tracked_emails,
      COUNT(*) FILTER (WHERE t.open_count > 0)::int AS opened_emails,
      COALESCE(SUM(t.open_count), 0)::int AS total_opens,
      COUNT(*) FILTER (WHERE t.click_count > 0)::int AS clicked_emails,
      COALESCE(SUM(t.click_count), 0)::int AS total_clicks
    FROM broadcast_email_tracking t
    ${DELIVERED_TRACKING_JOIN}
    WHERE t.campaign_id = $1`,
    [campaignId]
  );

  return mapEngagementStats(rows[0]);
}

async function getTrackingByCampaign(campaignId) {
  await ensureClickSchema();
  const { rows } = await db.getQuery()(
    `SELECT
      recipient_user_id,
      recipient_email,
      open_count,
      first_opened_at,
      last_opened_at,
      click_count,
      first_clicked_at,
      last_clicked_at
    FROM broadcast_email_tracking
    WHERE campaign_id = $1`,
    [campaignId]
  );

  return rows;
}

module.exports = {
  TRANSPARENT_GIF,
  getPublicBaseUrl,
  buildHtmlEmailBody,
  buildClickTrackingUrl,
  createTracking,
  recordOpen,
  recordClick,
  getOpenStats,
  getOpenStatsByCampaign,
  getTrackingByCampaign,
  ensureClickSchema
};
