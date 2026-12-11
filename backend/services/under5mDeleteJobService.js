/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Удаление объявлений с ценой < 5M. Состояние в data/under5m-delete/job.json:
 * при падении/рестарте backend status=running → авто-продолжить сессию.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');
const db = require('../db');
const { listingPriceAmount } = require('../utils/listingPrice');
const { deletePageFully } = require('./pageDeleteService');

const PRICE_LT = 5_000_000;
const DATA_ROOT = path.resolve(__dirname, '../data/under5m-delete');
const JOB_PATH = path.join(DATA_ROOT, 'job.json');
const DEFAULT_LOG = path.join(DATA_ROOT, 'deleted.jsonl');

let activeRun = null;
let stopRequested = false;

function sleep(ms) {
  return Promise.resolve().then(() => new Promise((r) => setTimeout(r, ms)));
}

function ensureRoot() {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
}

function readJob() {
  ensureRoot();
  if (!fs.existsSync(JOB_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(JOB_PATH, 'utf8'));
  } catch (e) {
    logger.warn(`[under5m-delete] bad job.json: ${e.message}`);
    return null;
  }
}

function writeJob(job) {
  ensureRoot();
  const next = {
    ...job,
    updated_at: new Date().toISOString(),
  };
  const tmp = `${JOB_PATH}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, JOB_PATH);
  return next;
}

function loadDoneIds(logPath) {
  const set = new Set();
  if (!fs.existsSync(logPath)) return set;
  for (const line of fs.readFileSync(logPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.ok && row.id) set.add(Number(row.id));
    } catch {
      /* skip */
    }
  }
  return set;
}

function autoResumeEnabled() {
  const env = process.env.UNDER5M_DELETE_AUTO_RESUME;
  if (env === '0' || env === 'false') return false;
  return true;
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

function assertNoForeignRunner(job) {
  if (!job || job.status !== 'running') return;
  if (job.pid && job.pid !== process.pid && isPidAlive(job.pid)) {
    const err = new Error(`under5m delete уже бежит в pid=${job.pid}`);
    err.code = 'ALREADY_RUNNING';
    throw err;
  }
}

/**
 * @param {{
 *   limit?: number,
 *   dryRun?: boolean,
 *   delayMs?: number,
 *   scanBatch?: number,
 *   logPath?: string,
 *   afterId?: number,
 *   resumeLog?: boolean,
 *   autoResume?: boolean,
 *   continueSession?: boolean,
 *   skipRag?: boolean,
 *   skipSwrCache?: boolean,
 *   purgeRagAtEnd?: boolean,
 * }} opts
 */
function resolveDelayMs(opts, prev) {
  if (opts.delayMs !== undefined && opts.delayMs !== null && opts.delayMs !== '') {
    return Math.max(0, Number(opts.delayMs));
  }
  if (prev && prev.delay_ms !== undefined && prev.delay_ms !== null) {
    return Math.max(0, Number(prev.delay_ms));
  }
  return 0;
}

async function runDelete(opts = {}) {
  if (activeRun) {
    const err = new Error('under5m delete уже выполняется');
    err.code = 'ALREADY_RUNNING';
    throw err;
  }

  assertNoForeignRunner(readJob());

  const dryRun = Boolean(opts.dryRun);
  ensureRoot();
  const prev = readJob();
  const continueSession = Boolean(opts.continueSession);
  const delayMs = resolveDelayMs(opts, continueSession ? prev : null);
  const scanBatch = Math.max(100, Number(opts.scanBatch || 500));
  const logPath = path.resolve(opts.logPath || DEFAULT_LOG);
  const resumeLog = opts.resumeLog !== false;
  const autoResume = opts.autoResume !== false;
  // mass under5m: RAG/SWR в конце / редко — быстрее delete
  const skipRag = opts.skipRag !== undefined
    ? Boolean(opts.skipRag)
    : (prev && Object.prototype.hasOwnProperty.call(prev, 'skip_rag')
      ? Boolean(prev.skip_rag)
      : true);
  const skipSwrCache = opts.skipSwrCache !== undefined
    ? Boolean(opts.skipSwrCache)
    : (prev && Object.prototype.hasOwnProperty.call(prev, 'skip_swr_cache')
      ? Boolean(prev.skip_swr_cache)
      : true);
  const purgeRagAtEnd = opts.purgeRagAtEnd !== undefined
    ? Boolean(opts.purgeRagAtEnd)
    : (prev && Object.prototype.hasOwnProperty.call(prev, 'purge_rag_at_end')
      ? Boolean(prev.purge_rag_at_end)
      : true);

  const limit = Math.max(1, Number(
    opts.limit
    || (continueSession && prev?.limit)
    || 2000
  ));

  let sessionDeleted = continueSession && prev?.status === 'running'
    ? Number(prev.session_deleted || 0)
    : 0;
  if (!Number.isFinite(sessionDeleted) || sessionDeleted < 0) sessionDeleted = 0;

  const done = resumeLog ? loadDoneIds(logPath) : new Set();
  let lastId = Number(opts.afterId || prev?.last_id || 0) || 0;
  let matched = 0;
  let deleted = 0;
  let failed = 0;
  let scanned = 0;
  stopRequested = false;

  const jobBase = {
    status: dryRun ? 'dry_run' : 'running',
    auto_resume: dryRun ? false : autoResume,
    limit,
    delay_ms: delayMs,
    skip_rag: skipRag,
    skip_swr_cache: skipSwrCache,
    purge_rag_at_end: purgeRagAtEnd,
    log: logPath,
    price_lt: PRICE_LT,
    session_deleted: sessionDeleted,
    already_logged_ok: done.size,
    last_id: lastId,
    started_at: continueSession && prev?.started_at
      ? prev.started_at
      : new Date().toISOString(),
    pid: process.pid,
  };
  if (!dryRun) writeJob(jobBase);

  logger.info(
    `[under5m-delete] start limit=${limit} session_deleted=${sessionDeleted} ` +
    `logged_ok=${done.size} resume=${continueSession} dry=${dryRun} ` +
    `delay_ms=${delayMs} skip_rag=${skipRag} skip_swr=${skipSwrCache}`
  );

  const q = db.getQuery();
  const logFd = dryRun ? null : fs.openSync(logPath, 'a');

  activeRun = {
    started_at: Date.now(),
    limit,
  };

  try {
    while (sessionDeleted + deleted + (dryRun ? matched : 0) < limit) {
      if (stopRequested) {
        logger.info('[under5m-delete] stop requested — оставляем status=running для resume');
        break;
      }

      const { rows } = await q(
        `SELECT id, slug, listing_price, show_in_blog, status
         FROM admin_pages_simple
         WHERE id > $1
           AND listing_price IS NOT NULL
           AND BTRIM(listing_price) <> ''
         ORDER BY id ASC
         LIMIT $2`,
        [lastId, scanBatch]
      );
      if (!rows.length) {
        logger.info('[under5m-delete] scan exhausted');
        return finishDoneSession({
          dryRun,
          jobBase,
          prev,
          sessionDeleted: sessionDeleted + deleted,
          deleted,
          failed,
          scanned,
          matched,
          lastId,
          logPath,
          skipRag,
          skipSwrCache,
          purgeRagAtEnd,
          reason: 'scan_exhausted',
        });
      }

      for (const row of rows) {
        if (stopRequested) break;
        lastId = Number(row.id);
        scanned += 1;
        if (done.has(lastId)) continue;

        const amount = listingPriceAmount(row.listing_price);
        if (amount == null || amount >= PRICE_LT) continue;
        if (!row.show_in_blog) continue;

        matched += 1;
        if (dryRun) {
          if (matched <= 5 || matched % 100 === 0) {
            console.log(`[dry] #${matched} id=${row.id} amount=${amount} ${row.slug}`);
          }
          if (sessionDeleted + matched >= limit) break;
          continue;
        }

        const progress = sessionDeleted + deleted + 1;
        process.stdout.write(`[${progress}/${limit}] id=${row.id} ${amount} … `);
        try {
          const result = await deletePageFully(row.id, {
            skipRag,
            skipSwrCache,
          });
          const ok = Boolean(result.ok);
          const entry = {
            id: row.id,
            slug: row.slug,
            amount,
            ok,
            media: result.media?.mediaDeleted || 0,
            reason: result.reason || null,
            at: new Date().toISOString(),
          };
          fs.writeSync(logFd, `${JSON.stringify(entry)}\n`);
          if (ok) {
            deleted += 1;
            done.add(row.id);
            console.log(`ok media=${entry.media}`);
            if (deleted % 25 === 0) {
              writeJob({
                ...jobBase,
                status: 'running',
                session_deleted: sessionDeleted + deleted,
                deleted_this_run: deleted,
                failed,
                scanned,
                last_id: lastId,
              });
            }
          } else {
            failed += 1;
            console.log(`FAIL ${result.reason}`);
          }
        } catch (e) {
          failed += 1;
          fs.writeSync(logFd, `${JSON.stringify({
            id: row.id,
            ok: false,
            error: e.message || String(e),
            at: new Date().toISOString(),
          })}\n`);
          console.log(`ERR ${e.message}`);
        }

        if (delayMs > 0) await sleep(delayMs);
        if (sessionDeleted + deleted >= limit) break;
      }

      if (stopRequested) break;
      if (!dryRun && sessionDeleted + deleted >= limit) break;
      if (dryRun && sessionDeleted + matched >= limit) break;
    }
  } finally {
    if (logFd != null) {
      try { fs.fsyncSync(logFd); } catch { /* ignore */ }
      fs.closeSync(logFd);
    }
    activeRun = null;
  }

  const totalSession = sessionDeleted + deleted;
  if (dryRun) {
    return {
      done: true,
      reason: 'dry_run',
      scanned,
      matched,
      deleted: 0,
      failed: 0,
      session_deleted: totalSession,
      last_id: lastId,
      log: logPath,
    };
  }

  if (stopRequested) {
    writeJob({
      ...jobBase,
      status: 'running',
      auto_resume: autoResume,
      session_deleted: totalSession,
      deleted_this_run: deleted,
      failed,
      scanned,
      last_id: lastId,
      stop_reason: 'interrupted',
    });
    return {
      done: false,
      reason: 'interrupted',
      scanned,
      matched,
      deleted,
      failed,
      session_deleted: totalSession,
      last_id: lastId,
      log: logPath,
    };
  }

  const reason = totalSession >= limit ? 'limit_reached' : 'complete';
  return finishDoneSession({
    dryRun: false,
    jobBase,
    prev,
    sessionDeleted: totalSession,
    deleted,
    failed,
    scanned,
    matched,
    lastId,
    logPath,
    skipRag,
    skipSwrCache,
    purgeRagAtEnd,
    reason,
  });
}

async function finishDoneSession({
  dryRun,
  jobBase,
  prev,
  sessionDeleted,
  deleted,
  failed,
  scanned,
  matched,
  lastId,
  logPath,
  skipRag,
  skipSwrCache,
  purgeRagAtEnd,
  reason,
}) {
  if (dryRun) {
    return {
      done: true,
      reason,
      scanned,
      matched,
      deleted: 0,
      failed: 0,
      session_deleted: sessionDeleted,
      last_id: lastId,
      log: logPath,
    };
  }

  let ragPurge = null;
  if (purgeRagAtEnd && skipRag) {
    try {
      ragPurge = await purgeRagFromDeletedLog(logPath, {
        afterOffset: Number(prev?.rag_purged_offset || 0) || 0,
      });
      logger.info(`[under5m-delete] rag purge: ${JSON.stringify(ragPurge)}`);
    } catch (e) {
      logger.warn(`[under5m-delete] rag purge: ${e.message}`);
      ragPurge = { ok: false, error: e.message };
    }
  }

  if (skipSwrCache) {
    try {
      await require('./feedCacheService').invalidateFeedCaches('under5m_delete');
    } catch { /* optional */ }
  }

  writeJob({
    ...jobBase,
    status: 'done',
    session_deleted: sessionDeleted,
    deleted_this_run: deleted,
    failed,
    scanned,
    last_id: lastId,
    finished_at: new Date().toISOString(),
    stop_reason: reason,
    rag_purge: ragPurge,
    rag_purged_offset: ragPurge?.offset_end != null
      ? ragPurge.offset_end
      : (prev?.rag_purged_offset || 0),
  });

  return {
    done: true,
    reason,
    scanned,
    matched,
    deleted,
    failed,
    session_deleted: sessionDeleted,
    last_id: lastId,
    log: logPath,
    rag_purge: ragPurge,
  };
}

/**
 * Удалить rag_chunks по ok-id из deleted.jsonl (после mass delete со skipRag).
 * @param {string} logPath
 * @param {{ afterOffset?: number, batchSize?: number }} [opts]
 */
async function purgeRagFromDeletedLog(logPath, opts = {}) {
  const afterOffset = Math.max(0, Number(opts.afterOffset) || 0);
  const batchSize = Math.max(50, Math.min(2000, Number(opts.batchSize) || 500));
  if (!fs.existsSync(logPath)) {
    return { ok: true, removed: 0, read: 0, offset_end: afterOffset, note: 'no_log' };
  }

  const raw = fs.readFileSync(logPath, 'utf8');
  const lines = raw.split('\n');
  const ids = [];
  for (let i = afterOffset; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.ok && row.id) ids.push(Number(row.id));
    } catch {
      /* skip */
    }
  }

  const rag = require('./ragPgvectorService');
  let removed = 0;
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    await Promise.all(chunk.map(async (id) => {
      await rag.removeDocument(id);
      removed += 1;
    }));
    if (i && i % (batchSize * 10) === 0) {
      logger.info(`[under5m-delete] rag purge progress ${i}/${ids.length}`);
    }
  }

  return {
    ok: true,
    removed,
    read: ids.length,
    offset_end: lines.length,
  };
}

function requestStop() {
  stopRequested = true;
}

function cancelAutoResume(reason = 'cancelled') {
  const prev = readJob() || {};
  writeJob({
    ...prev,
    status: 'cancelled',
    auto_resume: false,
    stop_reason: reason,
    finished_at: new Date().toISOString(),
  });
  requestStop();
  return readJob();
}

function isRunning() {
  return Boolean(activeRun);
}

/**
 * Вызывать из server.js после initDbPool.
 * Продолжает только прерванную сессию (status=running, auto_resume).
 */
function resumeIfInterrupted() {
  if (!autoResumeEnabled()) {
    logger.info('[under5m-delete] auto-resume disabled by env');
    return { resumed: false, reason: 'env_disabled' };
  }
  const job = readJob();
  if (!job || job.status !== 'running' || job.auto_resume === false) {
    return { resumed: false, reason: 'no_running_job' };
  }
  if (activeRun) {
    return { resumed: false, reason: 'already_active' };
  }
  if (job.pid && job.pid !== process.pid && isPidAlive(job.pid)) {
    return { resumed: false, reason: 'pid_still_alive', pid: job.pid };
  }

  const remaining = Math.max(1, Number(job.limit || 2000) - Number(job.session_deleted || 0));
  logger.info(
    `[under5m-delete] boot resume: session_deleted=${job.session_deleted || 0}/${job.limit}, ` +
    `remaining≈${remaining}, last_id=${job.last_id || 0}`
  );

  setImmediate(() => {
    // afterId=0: сканируем с начала, пропуск уже удалённых по deleted.jsonl
    // (last_id в job — только прогресс, не курсор «жёсткого» skip)
    runDelete({
      limit: Number(job.limit) || 2000,
      delayMs: job.delay_ms !== undefined && job.delay_ms !== null
        ? Number(job.delay_ms)
        : 0,
      logPath: job.log || DEFAULT_LOG,
      afterId: 0,
      resumeLog: true,
      autoResume: true,
      continueSession: true,
      skipRag: job.skip_rag !== false,
      skipSwrCache: job.skip_swr_cache !== false,
      purgeRagAtEnd: job.purge_rag_at_end !== false,
    }).then((summary) => {
      logger.info(`[under5m-delete] boot resume finished: ${JSON.stringify(summary)}`);
    }).catch((error) => {
      logger.error(`[under5m-delete] boot resume error: ${error.message}`);
      try {
        const cur = readJob() || job;
        writeJob({
          ...cur,
          status: 'running',
          auto_resume: true,
          last_error: error.message,
        });
      } catch { /* ignore */ }
    });
  });

  return { resumed: true, job };
}

module.exports = {
  PRICE_LT,
  DATA_ROOT,
  JOB_PATH,
  DEFAULT_LOG,
  readJob,
  writeJob,
  runDelete,
  requestStop,
  cancelAutoResume,
  isRunning,
  resumeIfInterrupted,
  loadDoneIds,
  purgeRagFromDeletedLog,
};
