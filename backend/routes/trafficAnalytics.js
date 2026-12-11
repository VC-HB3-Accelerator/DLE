/**
 * Обезличенная аналитика публичных страниц.
 * POST не хранит IP, user-agent или user_id; GET доступен редактору.
 */

const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { PERMISSIONS } = require('../shared/permissions');

const router = express.Router();
const DEVICES = new Set(['desktop', 'mobile', 'tablet']);
const PERIODS = new Set([1, 7, 30]);
const BOT_UA =
  /bot|crawl|spider|slurp|headless|lighthouse|preview|archive|monitor|semrush|ahrefs|bytespider|petal|claude|gptbot|anthropic|elevenlabs|yandex|google|bing/i;
const PUBLIC_PATH =
  /^(\/$|\/obyavleniya(?:\/|$)|\/store(?:\/|$)|\/content\/published(?:\/|$)|\/public\/page(?:\/|$)|\/book-call\/?$|\/conference\/join\/?$|\/listing-confirmation\/?$|\/connect-wallet\/?$)/;
const RETENTION_CHANCE = 0.01;
const PAGE_PATH_KEYS = [
  { pattern: /^\/obyavleniya\/([^/]+)\/?$/, kind: 'slug' },
  { pattern: /^\/content\/published\/([^/]+)\/?$/, kind: 'slug' },
  { pattern: /^\/public\/page\/(\d+)\/?$/, kind: 'id' },
];

const collectLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

function cleanText(value, max = 100) {
  if (typeof value !== 'string') return null;
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
  return clean || null;
}

function cleanPath(value) {
  if (typeof value !== 'string') return null;
  const path = value.split(/[?#]/)[0].slice(0, 300);
  return PUBLIC_PATH.test(path) ? path : null;
}

function referrerHost(value, ownHost) {
  const clean = cleanText(value, 500);
  if (!clean) return null;
  try {
    const hostname = new URL(clean).hostname.toLowerCase().replace(/^www\./, '');
    const current = String(ownHost || '')
      .toLowerCase()
      .replace(/^www\./, '');
    return hostname && hostname !== current ? hostname.slice(0, 120) : null;
  } catch (_) {
    return null;
  }
}

function pageKey(path) {
  for (const { pattern, kind } of PAGE_PATH_KEYS) {
    const match = pattern.exec(path);
    if (!match) continue;
    if (kind === 'id') return { kind, value: Number(match[1]) };
    try {
      return { kind, value: decodeURIComponent(match[1]) };
    } catch (_) {
      return { kind, value: match[1] };
    }
  }
  return null;
}

/** Реакции и комментарии за период для строк «Популярные страницы»; путь → id страницы. */
async function attachPageEngagement(pages, days, periodSql) {
  const keys = pages.map((page) => pageKey(page.path));
  const slugs = [...new Set(keys.filter((key) => key?.kind === 'slug').map((key) => key.value))];
  const pageIdBySlug = new Map();
  if (slugs.length) {
    const { rows } = await db.getQuery()(
      `SELECT slug, page_id
         FROM (
           SELECT slug, page_id, 1 AS priority
             FROM admin_page_slug_aliases
            WHERE slug = ANY($1::text[])
           UNION ALL
           SELECT slug, id AS page_id, 2 AS priority
             FROM admin_pages_simple
            WHERE slug = ANY($1::text[])
         ) matched
        ORDER BY priority`,
      [slugs]
    );
    for (const row of rows) pageIdBySlug.set(row.slug, Number(row.page_id));
  }

  const pageIds = keys.map((key) => {
    if (!key) return null;
    return key.kind === 'id' ? key.value : pageIdBySlug.get(key.value) || null;
  });
  const uniqueIds = [...new Set(pageIds.filter(Boolean))];
  const countsById = new Map();
  if (uniqueIds.length) {
    const { rows } = await db.getQuery()(
      `SELECT ids.page_id,
              (SELECT COUNT(*)::int FROM blog_reactions r
                WHERE r.page_id = ids.page_id AND r.created_at >= ${periodSql}) AS reactions,
              (SELECT COUNT(*)::int FROM blog_comments c
                WHERE c.page_id = ids.page_id AND c.is_hidden = FALSE
                  AND c.created_at >= ${periodSql}) AS comments
         FROM unnest($2::int[]) AS ids(page_id)`,
      [days, uniqueIds]
    );
    for (const row of rows) countsById.set(Number(row.page_id), row);
  }

  return pages.map((page, index) => {
    const counts = countsById.get(pageIds[index]);
    return {
      ...page,
      reactions: counts ? Number(counts.reactions) || 0 : 0,
      comments: counts ? Number(counts.comments) || 0 : 0,
    };
  });
}

/** Подписки на ленту; таблицы создаёт blogSubscriptionService при первом обращении. */
async function subscriptionTotals(params, periodSql) {
  const { rows } = await db.getQuery()(
    `SELECT to_regclass('blog_subscriptions') IS NOT NULL AS has_subscriptions,
            to_regclass('blog_subscription_sends') IS NOT NULL AS has_sends`
  );
  const tables = rows[0] || {};
  const totals = { new_subscriptions: 0, active_subscriptions: 0, notifications_sent: 0 };
  if (tables.has_subscriptions) {
    const result = await db.getQuery()(
      `SELECT COUNT(*)::int AS active,
              COUNT(*) FILTER (WHERE created_at >= ${periodSql})::int AS created
         FROM blog_subscriptions`,
      params
    );
    totals.active_subscriptions = Number(result.rows[0]?.active) || 0;
    totals.new_subscriptions = Number(result.rows[0]?.created) || 0;
  }
  if (tables.has_sends) {
    const result = await db.getQuery()(
      `SELECT COUNT(*)::int AS sent
         FROM blog_subscription_sends
        WHERE created_at >= ${periodSql}
          AND 'sent' IN (email_status, chat_status, telegram_status)`,
      params
    );
    totals.notifications_sent = Number(result.rows[0]?.sent) || 0;
  }
  return totals;
}

router.post('/view', collectLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const visitorId = cleanText(body.visitor_id, 80);
    const pagePath = cleanPath(body.page);
    const device = DEVICES.has(body.device) ? body.device : null;
    const userAgent = String(req.get('user-agent') || '');
    if (
      !visitorId ||
      !/^[a-z0-9-]{20,80}$/i.test(visitorId) ||
      !pagePath ||
      !device ||
      BOT_UA.test(userAgent)
    ) {
      return res.status(204).end();
    }

    const visitorHash = crypto.createHash('sha256').update(visitorId).digest('hex');
    const referrer = referrerHost(body.referrer, req.hostname);
    await db.getQuery()(
      `WITH visitor AS (
         INSERT INTO traffic_visitors (visitor_hash, first_seen, last_seen)
         VALUES ($1, NOW(), NOW())
         ON CONFLICT (visitor_hash) DO UPDATE SET last_seen = NOW()
         RETURNING visitor_hash
       )
       INSERT INTO traffic_page_views
         (visitor_hash, page_path, referrer_host, utm_source, utm_medium, utm_campaign, device)
       SELECT visitor_hash, $2, $3, $4, $5, $6, $7
         FROM visitor
        WHERE NOT EXISTS (
          SELECT 1
            FROM traffic_page_views recent
           WHERE recent.visitor_hash = $1
             AND recent.page_path = $2
             AND recent.viewed_at > NOW() - INTERVAL '5 seconds'
        )`,
      [
        visitorHash,
        pagePath,
        referrer,
        cleanText(body.utm_source, 80),
        cleanText(body.utm_medium, 80),
        cleanText(body.utm_campaign, 120),
        device,
      ]
    );

    if (Math.random() < RETENTION_CHANCE) {
      db.getQuery()(
        `WITH removed_views AS (
           DELETE FROM traffic_page_views
            WHERE viewed_at < NOW() - INTERVAL '90 days'
            RETURNING visitor_hash
         )
         DELETE FROM traffic_visitors visitor
          WHERE visitor.last_seen < NOW() - INTERVAL '90 days'
            AND NOT EXISTS (
              SELECT 1 FROM traffic_page_views view
               WHERE view.visitor_hash = visitor.visitor_hash
            )`
      ).catch((error) => logger.warn('[traffic] retention:', error.message));
    }
    return res.status(204).end();
  } catch (error) {
    logger.warn('[traffic] collect failed:', error.message);
    return res.status(204).end();
  }
});

router.get(
  '/summary',
  requireAuth,
  requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS),
  async (req, res) => {
    try {
      const requestedDays = Number(req.query.days);
      const days = PERIODS.has(requestedDays) ? requestedDays : 7;
      const params = [days];
      const periodSql = `
        ((NOW() AT TIME ZONE 'Europe/Moscow')::date - ($1::int - 1))
        AT TIME ZONE 'Europe/Moscow'
      `;

      const [
        totalsResult,
        seriesResult,
        pagesResult,
        sourcesResult,
        devicesResult,
        engagementResult,
        subscriptions,
      ] = await Promise.all([
        db.getQuery()(
          `WITH active AS (
             SELECT DISTINCT visitor_hash
               FROM traffic_page_views
              WHERE viewed_at >= ${periodSql}
           )
           SELECT
             (SELECT COUNT(*)::int FROM traffic_page_views WHERE viewed_at >= ${periodSql}) AS page_views,
             COUNT(*)::int AS visitors,
             COUNT(*) FILTER (WHERE v.first_seen >= ${periodSql})::int AS new_visitors
           FROM active a
           JOIN traffic_visitors v USING (visitor_hash)`,
          params
        ),
        db.getQuery()(
          `WITH days AS (
             SELECT generate_series(
               (NOW() AT TIME ZONE 'Europe/Moscow')::date - ($1::int - 1),
               (NOW() AT TIME ZONE 'Europe/Moscow')::date,
               INTERVAL '1 day'
             )::date AS day
           ),
           daily AS (
             SELECT
               (p.viewed_at AT TIME ZONE 'Europe/Moscow')::date AS day,
               COUNT(*)::int AS page_views,
               COUNT(DISTINCT p.visitor_hash)::int AS visitors,
               COUNT(DISTINCT p.visitor_hash)
                 FILTER (
                   WHERE (v.first_seen AT TIME ZONE 'Europe/Moscow')::date =
                         (p.viewed_at AT TIME ZONE 'Europe/Moscow')::date
                 )::int AS new_visitors
             FROM traffic_page_views p
             JOIN traffic_visitors v USING (visitor_hash)
             WHERE p.viewed_at >= ${periodSql}
             GROUP BY 1
           ),
           daily_engagement AS (
             SELECT day, SUM(reactions)::int AS reactions, SUM(comments)::int AS comments
               FROM (
                 SELECT (created_at AT TIME ZONE 'Europe/Moscow')::date AS day,
                        1 AS reactions, 0 AS comments
                   FROM blog_reactions
                  WHERE created_at >= ${periodSql}
                 UNION ALL
                 SELECT (created_at AT TIME ZONE 'Europe/Moscow')::date AS day,
                        0 AS reactions, 1 AS comments
                   FROM blog_comments
                  WHERE created_at >= ${periodSql} AND is_hidden = FALSE
               ) events
              GROUP BY day
           )
           SELECT d.day, COALESCE(x.page_views, 0)::int AS page_views,
                  COALESCE(x.visitors, 0)::int AS visitors,
                  COALESCE(x.new_visitors, 0)::int AS new_visitors,
                  COALESCE(e.reactions, 0)::int AS reactions,
                  COALESCE(e.comments, 0)::int AS comments
             FROM days d
             LEFT JOIN daily x USING (day)
             LEFT JOIN daily_engagement e USING (day)
            ORDER BY d.day`,
          params
        ),
        db.getQuery()(
          `SELECT page_path AS path, COUNT(*)::int AS page_views,
                  COUNT(DISTINCT visitor_hash)::int AS visitors
             FROM traffic_page_views
            WHERE viewed_at >= ${periodSql}
            GROUP BY page_path
            ORDER BY page_views DESC, visitors DESC
            LIMIT 50`,
          params
        ),
        db.getQuery()(
          `SELECT
             CASE
               WHEN utm_source IS NOT NULL THEN utm_source
               WHEN referrer_host IS NOT NULL THEN referrer_host
               ELSE 'Прямые переходы'
             END AS source,
             COUNT(*)::int AS page_views,
             COUNT(DISTINCT visitor_hash)::int AS visitors
           FROM traffic_page_views
           WHERE viewed_at >= ${periodSql}
           GROUP BY 1
           ORDER BY visitors DESC, page_views DESC
           LIMIT 20`,
          params
        ),
        db.getQuery()(
          `SELECT device, COUNT(*)::int AS page_views,
                  COUNT(DISTINCT visitor_hash)::int AS visitors
             FROM traffic_page_views
            WHERE viewed_at >= ${periodSql}
            GROUP BY device
            ORDER BY visitors DESC`,
          params
        ),
        db.getQuery()(
          `SELECT
             (SELECT COUNT(*)::int FROM blog_reactions WHERE created_at >= ${periodSql}) AS reactions,
             (SELECT COUNT(*)::int FROM blog_comments
               WHERE created_at >= ${periodSql} AND is_hidden = FALSE) AS comments`,
          params
        ),
        subscriptionTotals(params, periodSql),
      ]);

      const pages = await attachPageEngagement(pagesResult.rows, days, periodSql);
      const engagement = engagementResult.rows[0] || {};
      const totals = totalsResult.rows[0] || {};
      const visitors = Number(totals.visitors) || 0;
      const newVisitors = Number(totals.new_visitors) || 0;
      return res.json({
        days,
        totals: {
          visitors,
          new_visitors: newVisitors,
          returning_visitors: Math.max(0, visitors - newVisitors),
          page_views: Number(totals.page_views) || 0,
          reactions: Number(engagement.reactions) || 0,
          comments: Number(engagement.comments) || 0,
          ...subscriptions,
        },
        series: seriesResult.rows,
        pages,
        sources: sourcesResult.rows,
        devices: devicesResult.rows,
      });
    } catch (error) {
      logger.error('[traffic] summary failed:', error);
      return res.status(500).json({ error: 'Не удалось загрузить аналитику посещений' });
    }
  }
);

module.exports = router;
