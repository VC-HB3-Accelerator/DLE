/**
 * Durable bulk publication of listing drafts.
 * The selected page ids are snapshotted in PostgreSQL; publication runs as a
 * resumable background job so an HTTP request never owns the long operation.
 */

const db = require('../db');
const logger = require('../utils/logger');
const listingTerm = require('./listingTermService');
const catalogFilters = require('./catalogFiltersService');
const blogContentAccess = require('./blogContentAccessService');
const accessResolver = require('./accessResolverService');
const feedCache = require('./feedCacheService');
const PUBLISH_BATCH_SIZE = Math.min(
  Math.max(Number(process.env.LISTING_DRAFT_PUBLISH_BATCH_SIZE) || 100, 10),
  500
);
const MAX_EXPLICIT_IDS = 10000;
const MAX_EXCLUDED_IDS = 10000;

let publishJobChain = Promise.resolve();
const queuedPublishJobIds = new Set();

function inputError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.expose = status < 500;
  return error;
}

function normalizeIds(raw, max, label) {
  const ids = [...new Set((Array.isArray(raw) ? raw : [])
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length > max) throw inputError(`${label}: не больше ${max}`);
  return ids;
}

function percent(done, total) {
  if (!total) return 0;
  if (done >= total) return 100;
  return Math.max(1, Math.floor((done * 100) / total));
}

function mapJob(row) {
  if (!row) return null;
  const total = Number(row.total) || 0;
  const processed = Number(row.processed) || 0;
  return {
    id: String(row.id),
    status: row.status,
    phase: row.phase,
    requestedBy: row.requested_by,
    ownerUserId: row.owner_user_id,
    selectionMode: row.selection_mode,
    expiredOnly: Boolean(row.expired_only),
    listingTermDays: Number(row.listing_term_days),
    total,
    processed,
    published: Number(row.published_count) || 0,
    pending: Number(row.pending_count) || 0,
    skipped: Number(row.skipped_count) || 0,
    skippedCatalog: Number(row.skipped_catalog_count) || 0,
    publishPercent: percent(processed, total),
    error: row.error_summary || null,
    createdAt: row.created_at,
    startedAt: row.started_at,
    publishFinishedAt: row.publish_finished_at,
    finishedAt: row.finished_at,
  };
}

async function getJob(jobId) {
  const { rows } = await db.getQuery()(
    `SELECT * FROM listing_draft_publish_jobs WHERE id = $1`,
    [jobId]
  );
  return mapJob(rows[0]);
}

async function getOwnedJob(jobId, ownerUserId) {
  const { rows } = await db.getQuery()(
    `SELECT * FROM listing_draft_publish_jobs WHERE id = $1 AND owner_user_id = $2`,
    [jobId, ownerUserId]
  );
  return mapJob(rows[0]);
}

async function createJob({
  ownerUserId,
  requestedBy = ownerUserId,
  selectionMode = 'explicit',
  ids = [],
  excludedIds = [],
  expiredOnly = false,
  listingTermDays = listingTerm.DEFAULT_LISTING_TERM_DAYS,
}) {
  const ownerId = Number(ownerUserId);
  if (!Number.isInteger(ownerId) || ownerId <= 0) throw inputError('Не определён владелец черновиков');
  const mode = selectionMode === 'all' ? 'all' : 'explicit';
  const selectedIds = normalizeIds(ids, MAX_EXPLICIT_IDS, 'Слишком много выбранных ID');
  const excluded = normalizeIds(excludedIds, MAX_EXCLUDED_IDS, 'Слишком много исключений');
  if (mode === 'explicit' && !selectedIds.length) throw inputError('Выберите хотя бы один черновик');

  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [209, ownerId]);
    const active = await client.query(
      `SELECT id FROM listing_draft_publish_jobs
       WHERE owner_user_id = $1
         AND status IN ('pending', 'running')
         AND phase = 'publishing'
       ORDER BY id DESC LIMIT 1`,
      [ownerId]
    );
    if (active.rows[0]) {
      throw inputError(`Уже выполняется задание ${active.rows[0].id}`, 409);
    }

    const inserted = await client.query(
      `INSERT INTO listing_draft_publish_jobs (
         requested_by, owner_user_id, selection_mode, expired_only, listing_term_days
       ) VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [requestedBy || ownerId, ownerId, mode, Boolean(expiredOnly), listingTermDays]
    );
    const job = inserted.rows[0];

    if (mode === 'all') {
      await client.query(
        `INSERT INTO listing_draft_publish_job_items (job_id, page_id)
         SELECT $1, p.id
         FROM admin_pages_simple p
         WHERE p.owner_user_id = $2
           AND p.status = 'draft'
           AND p.show_in_blog = TRUE
           AND (NOT $3::boolean OR p.expired_at IS NOT NULL)
           AND NOT (p.id = ANY($4::int[]))
         ON CONFLICT DO NOTHING`,
        [job.id, ownerId, Boolean(expiredOnly), excluded]
      );
    } else {
      await client.query(
        `INSERT INTO listing_draft_publish_job_items (job_id, page_id)
         SELECT $1, id FROM unnest($2::int[]) AS selected(id)
         ON CONFLICT DO NOTHING`,
        [job.id, selectedIds]
      );
    }

    const count = await client.query(
      `SELECT count(*)::int AS total FROM listing_draft_publish_job_items WHERE job_id = $1`,
      [job.id]
    );
    const total = Number(count.rows[0]?.total) || 0;
    if (!total) throw inputError('В выбранном фильтре нет черновиков');
    const updated = await client.query(
      `UPDATE listing_draft_publish_jobs SET total = $2 WHERE id = $1 RETURNING *`,
      [job.id, total]
    );
    await client.query('COMMIT');
    return mapJob(updated.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function currentAccess(job) {
  const access = await accessResolver.resolveAccess(job.ownerUserId);
  if (!blogContentAccess.canCreatePage(access)) {
    throw inputError('Права на публикацию объявлений отозваны', 403);
  }
  if (Number(job.listingTermDays) === 0 && !blogContentAccess.canPublishDirectly(access)) {
    throw inputError('Право на бессрочное размещение отозвано', 403);
  }
  return access;
}

async function pendingPageIds(jobId) {
  const { rows } = await db.getQuery()(
    `SELECT page_id FROM listing_draft_publish_job_items
     WHERE job_id = $1 AND publish_status = 'pending'
     ORDER BY page_id ASC LIMIT $2`,
    [jobId, PUBLISH_BATCH_SIZE]
  );
  return rows.map((row) => Number(row.page_id));
}

async function loadBatchPages(ids, sections) {
  const [pageResult, attrsResult] = await Promise.all([
    db.getQuery()(
      `SELECT *,
              (expired_at IS NOT NULL AND updated_at <= expired_at) AS unchanged_since_expiry
       FROM admin_pages_simple WHERE id = ANY($1::int[])`,
      [ids]
    ),
    db.getQuery()(
      `SELECT page_id, attr_key, attr_value, sort_order
       FROM page_catalog_attrs WHERE page_id = ANY($1::int[])
       ORDER BY page_id, sort_order, attr_key`,
      [ids]
    ).catch(() => ({ rows: [] })),
  ]);
  const attrs = new Map();
  for (const row of attrsResult.rows) {
    if (!attrs.has(Number(row.page_id))) attrs.set(Number(row.page_id), []);
    attrs.get(Number(row.page_id)).push({
      key: row.attr_key,
      value: row.attr_value,
      sort_order: row.sort_order,
    });
  }
  return {
    pages: new Map(pageResult.rows.map((row) => [Number(row.id), row])),
    attrs,
    sections,
  };
}

async function markItems(query, jobId, ids, publishStatus, { reason = null } = {}) {
  if (!ids.length) return;
  await query(
    `UPDATE listing_draft_publish_job_items
     SET publish_status = $3, skip_reason = $4, processed_at = NOW()
     WHERE job_id = $1 AND page_id = ANY($2::int[]) AND publish_status = 'pending'`,
    [jobId, ids, publishStatus, reason]
  );
}

async function processPublishBatch(job, sections) {
  const ids = await pendingPageIds(job.id);
  if (!ids.length) return false;
  const access = await currentAccess(job);
  const canPublish = blogContentAccess.canPublishDirectly(access);
  const loaded = await loadBatchPages(ids, sections);
  const publishIds = [];
  const moderationIds = [];
  const skipped = { not_found: [], not_draft: [], forbidden: [], catalog: [] };

  for (const id of ids) {
    const page = loaded.pages.get(id);
    if (!page) {
      skipped.not_found.push(id);
      continue;
    }
    if (page.status !== 'draft' || page.visibility !== 'public' || page.show_in_blog !== true) {
      skipped.not_draft.push(id);
      continue;
    }
    if (!blogContentAccess.canWritePage(access, page, job.ownerUserId)) {
      skipped.forbidden.push(id);
      continue;
    }
    const section = page.catalog_section_id
      ? loaded.sections.get(String(page.catalog_section_id))
      : null;
    const missing = catalogFilters.listingCatalogMissingForSection({
      section,
      catalog_attrs: loaded.attrs.get(id) || [],
      brandCustom: page.settings?.listing_brand_custom,
    });
    if (missing.length) {
      skipped.catalog.push(id);
      continue;
    }
    if (canPublish || page.unchanged_since_expiry) publishIds.push(id);
    else moderationIds.push(id);
  }

  const client = await db.getPool().connect();
  let published = [];
  let moderation = [];
  try {
    await client.query('BEGIN');
    if (publishIds.length) {
      const { rows } = await client.query(
        `UPDATE admin_pages_simple
         SET status = 'published', listing_term_days = $2::smallint, updated_at = NOW(),
             listing_fresh_at = NOW(),
             published_until = ${listingTerm.publishedUntilSql('$2::smallint')}, expired_at = NULL
         WHERE id = ANY($1::int[]) AND status = 'draft'
         RETURNING id`,
        [publishIds, job.listingTermDays]
      );
      published = rows.map((row) => Number(row.id));
    }
    if (moderationIds.length) {
      const { rows } = await client.query(
        `UPDATE admin_pages_simple
         SET status = 'pending', listing_term_days = $2::smallint, updated_at = NOW()
         WHERE id = ANY($1::int[]) AND status = 'draft'
         RETURNING id`,
        [moderationIds, job.listingTermDays]
      );
      moderation = rows.map((row) => Number(row.id));
    }

    const raced = [
      ...publishIds.filter((id) => !published.includes(id)),
      ...moderationIds.filter((id) => !moderation.includes(id)),
    ];
    skipped.not_draft.push(...raced);
    const query = (sql, params) => client.query(sql, params);
    await markItems(query, job.id, published, 'published');
    await markItems(query, job.id, moderation, 'moderation');
    for (const [reason, pageIds] of Object.entries(skipped)) {
      await markItems(query, job.id, pageIds, 'skipped', { reason });
    }

    const skippedCount = Object.values(skipped).reduce((sum, pageIds) => sum + pageIds.length, 0);
    await client.query(
      `UPDATE listing_draft_publish_jobs SET
         status = CASE WHEN status = 'pending' THEN 'running' ELSE status END,
         started_at = COALESCE(started_at, NOW()),
         processed = processed + $2,
         published_count = published_count + $3,
         pending_count = pending_count + $4,
         skipped_count = skipped_count + $5,
         skipped_catalog_count = skipped_catalog_count + $6
       WHERE id = $1`,
      [job.id, ids.length, published.length, moderation.length, skippedCount, skipped.catalog.length]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (published.length) {
    // Не сбрасывать L1+L2 на каждый батч — coalesce в feedCache (~60с) + flush в конце фазы.
    feedCache.scheduleInvalidateFeedCaches('listing_draft_publish');
  }
  await new Promise((resolve) => setImmediate(resolve));
  return true;
}

/** Все пакеты обработаны: закрываем задание и сбрасываем кэш ленты одним flush. */
async function finishPublishJob(jobId) {
  await feedCache.flushPendingFeedCacheInvalidation('listing_draft_publish_done');
  await db.getQuery()(
    `UPDATE listing_draft_publish_jobs SET
       status = 'done', phase = 'done', processed = total,
       publish_finished_at = COALESCE(publish_finished_at, NOW()), finished_at = NOW()
     WHERE id = $1 AND phase IN ('publishing', 'seo') AND status IN ('pending', 'running')`,
    [jobId]
  );
}

async function isCancelled(jobId) {
  const { rows } = await db.getQuery()(
    `SELECT status FROM listing_draft_publish_jobs WHERE id = $1`,
    [jobId]
  );
  return rows[0]?.status === 'cancelled';
}

async function failJob(jobId, error) {
  logger.error(`[ListingDraftPublishJob] failed id=${jobId}:`, error);
  await db.getQuery()(
    `UPDATE listing_draft_publish_jobs
     SET status = 'failed', error_summary = $2, finished_at = NOW()
     WHERE id = $1 AND status <> 'cancelled'`,
    [jobId, error.message || String(error)]
  ).catch(() => {});
}

async function runPublishJob(jobId) {
  let job = await getJob(jobId);
  if (!job || ['done', 'failed', 'cancelled'].includes(job.status)) return job;
  // Задания, начатые до удаления SEO-фазы, уже опубликовали все пакеты: только закрываем
  if (job.phase === 'seo') {
    await finishPublishJob(job.id);
    return getJob(job.id);
  }
  if (job.phase !== 'publishing') return job;
  try {
    const sections = new Map((await catalogFilters.listSections({ activeOnly: false }))
      .map((section) => [String(section.id), section]));
    while (job.phase === 'publishing') {
      if (await isCancelled(job.id)) return getJob(job.id);
      if (!await processPublishBatch(job, sections)) {
        await finishPublishJob(job.id);
        break;
      }
      job = await getJob(job.id);
    }
  } catch (error) {
    await failJob(jobId, error);
  }
  return getJob(jobId);
}

function enqueueJob(jobId) {
  const id = String(jobId);
  if (queuedPublishJobIds.has(id)) return Promise.resolve(null);
  queuedPublishJobIds.add(id);
  const run = publishJobChain
    .then(() => runPublishJob(id), () => runPublishJob(id))
    .finally(() => {
      queuedPublishJobIds.delete(id);
    });
  publishJobChain = run.then(() => undefined, () => undefined);
  return run;
}

async function startJob(payload) {
  const job = await createJob(payload);
  enqueueJob(job.id).catch((error) => {
    logger.error(`[ListingDraftPublishJob] queue id=${job.id}:`, error);
  });
  return job;
}

async function cancelJob(jobId, ownerUserId) {
  const { rows } = await db.getQuery()(
    `UPDATE listing_draft_publish_jobs
     SET status = 'cancelled', error_summary = 'Остановлено пользователем', finished_at = NOW()
     WHERE id = $1 AND owner_user_id = $2 AND status IN ('pending', 'running')
     RETURNING *`,
    [jobId, ownerUserId]
  );
  if (rows[0]) return mapJob(rows[0]);
  return getOwnedJob(jobId, ownerUserId);
}

async function resumeInterruptedJobs() {
  const { rows } = await db.getQuery()(
    `SELECT id, phase FROM listing_draft_publish_jobs
     WHERE status IN ('pending', 'running') ORDER BY id ASC`
  );
  for (const row of rows) {
    enqueueJob(row.id);
  }
  return rows.length;
}

function initialize() {
  resumeInterruptedJobs()
    .then((count) => {
      if (count) logger.info(`[ListingDraftPublishJob] resumed: ${count}`);
    })
    .catch((error) => logger.warn(`[ListingDraftPublishJob] initialize: ${error.message}`));
}

module.exports = {
  MAX_EXPLICIT_IDS,
  MAX_EXCLUDED_IDS,
  normalizeIds,
  mapJob,
  createJob,
  startJob,
  getJob,
  getOwnedJob,
  cancelJob,
  runJob: runPublishJob,
  runPublishJob,
  enqueueJob,
  resumeInterruptedJobs,
  initialize,
};
