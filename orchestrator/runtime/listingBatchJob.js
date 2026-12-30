'use strict';

/**
 * Listing media batch job contract + soft-ask helpers (lab).
 * Schema: orchestrator/schemas/listing-batch-job.schema.json
 */

const crypto = require('crypto');
const path = require('path');

const KIND = 'listing_media_batch';
const DEFAULT_IMAGE_MODEL = process.env.QWEN_IMAGE_MODEL || null;
const DEFAULT_TIMEOUT = Number(process.env.ORCH_SOFT_ASK_TIMEOUT_SEC || 120);
const DEFAULT_CONTINUE = process.env.ORCH_SOFT_ASK_CONTINUE_POLICY || 'auto';

function slugifyPart(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[ё]/g, 'е')
    .replace(/[^a-z0-9а-яa-z]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

function albumSlug(brand, model) {
  return `${slugifyPart(brand)}-${slugifyPart(model)}`;
}

function nowIso() {
  return new Date().toISOString();
}

/**
 * @param {object} opts
 * @param {Array<{brand:string,model:string}>} opts.targets
 * @param {string} [opts.userPrompt]
 * @param {string|null} [opts.sourceFile]
 * @param {number} opts.ownerUserId
 * @param {number} opts.targetOwnerUserId
 * @param {number} [opts.softAskTimeoutSec]
 * @param {'auto'|'pause'|'fail'} [opts.continuePolicy]
 */
function createListingBatchJob(opts) {
  const targetsIn = Array.isArray(opts.targets) ? opts.targets : [];
  if (!targetsIn.length) throw new Error('listing_batch: empty targets');

  const timeoutSec = Math.min(
    3600,
    Math.max(30, Number(opts.softAskTimeoutSec || DEFAULT_TIMEOUT) || 120)
  );
  const continuePolicy = ['auto', 'pause', 'fail'].includes(opts.continuePolicy)
    ? opts.continuePolicy
    : DEFAULT_CONTINUE;

  const targets = targetsIn.map((t, i) => {
    const brand = String(t.brand || '').trim();
    const model = String(t.model || '').trim();
    if (!brand || !model) throw new Error(`listing_batch: bad target #${i}`);
    return {
      id: t.id || `t${i + 1}-${slugifyPart(brand)}-${slugifyPart(model)}`,
      brand,
      model,
      album_slug: albumSlug(brand, model),
      status: 'queued',
      pool_id: null,
      pool_dir: null,
      keep: [],
      keep_target: Number(t.keep_target || opts.poolTarget || 8),
      gen_dir: null,
      album_dir: null,
      cycles: 0,
      error: null,
      engines: [],
      critic_summary: {},
    };
  });

  return {
    id: opts.id || crypto.randomUUID(),
    kind: KIND,
    status: 'queued',
    run_mode: opts.runMode || process.env.ORCH_RUN_MODE || 'execute',
    owner_user_id: Number(opts.ownerUserId),
    target_owner_user_id: Number(opts.targetOwnerUserId),
    skill_id: 'listing-package-8plus1',
    user_prompt: String(opts.userPrompt || '').trim(),
    source_file: opts.sourceFile || null,
    image_model: opts.imageModel || DEFAULT_IMAGE_MODEL,
    photo_recipe: 'listing-package-8plus1/photo-recipe.md',
    soft_ask: {
      timeout_sec: timeoutSec,
      continue_policy: continuePolicy,
      on_human_edit: 'retry_target_cycle',
      asked_at: null,
      deadline_at: null,
      last_response: null,
    },
    cursor: { target_index: 0, phase: 'parse' },
    targets,
    limits: {
      max_parallel_targets: 1,
      max_cycles_per_target: 5,
      pool_target: Number(opts.poolTarget || 8),
    },
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

function currentTarget(job) {
  const i = job.cursor?.target_index ?? 0;
  return job.targets[i] || null;
}

/** Enter soft-ask keep gate for current target. */
function enterSoftAsk(job) {
  const asked = new Date();
  const sec = Number(job.soft_ask?.timeout_sec || DEFAULT_TIMEOUT);
  job.status = 'waiting_human';
  job.cursor.phase = 'soft_ask_keep';
  job.soft_ask.asked_at = asked.toISOString();
  job.soft_ask.deadline_at = new Date(asked.getTime() + sec * 1000).toISOString();
  job.soft_ask.last_response = null;
  const t = currentTarget(job);
  if (t) t.status = 'waiting_keep';
  job.updated_at = nowIso();
  return {
    type: 'soft_ask',
    question_id: 'keep_pool',
    prompt: t
      ? `Пул для ${t.brand} ${t.model}: оставьте до ${t.keep_target} фото (✕ = убрать). Молчание ${sec}с → продолжим автоматически.`
      : 'Проверьте пул фото',
    timeout_sec: sec,
    continue_policy: job.soft_ask.continue_policy,
    deadline_at: job.soft_ask.deadline_at,
  };
}

/**
 * Human answered while waiting_human.
 * @returns {{ action: 'retry_cycle'|'continue'|'cancel', job }}
 */
function applyHumanResponse(job, response) {
  const type = String(response?.type || '').toLowerCase();
  job.soft_ask.last_response = {
    type,
    files: Array.isArray(response?.files) ? response.files : undefined,
    text: response?.text || undefined,
    at: nowIso(),
  };
  job.updated_at = nowIso();

  if (type === 'cancel') {
    job.status = 'cancelled';
    job.cursor.phase = 'done';
    return { action: 'cancel', job };
  }

  const t = currentTarget(job);
  if (type === 'drop' || type === 'keep') {
    if (t && Array.isArray(response.files)) t.keep = response.files.slice();
    if (t) {
      t.cycles = (t.cycles || 0) + 1;
      const maxC = job.limits?.max_cycles_per_target || 5;
      if (t.cycles > maxC) {
        t.status = 'failed';
        t.error = 'max_cycles_exceeded';
        return advanceToNextTarget(job);
      }
    }
    job.status = 'running';
    job.cursor.phase = 'search_pool';
    if (t) t.status = 'searching';
    job.soft_ask.asked_at = null;
    job.soft_ask.deadline_at = null;
    return { action: 'retry_cycle', job };
  }

  // continue / approve keep as-is
  if (t && Array.isArray(response?.files) && response.files.length) {
    t.keep = response.files.slice();
  }
  job.status = 'running';
  job.cursor.phase = 'generate';
  if (t) t.status = 'generating';
  job.soft_ask.asked_at = null;
  job.soft_ask.deadline_at = null;
  return { action: 'continue', job };
}

/**
 * Poll soft-ask deadline. If expired → continue_policy.
 * @returns {{ action: 'wait'|'continue'|'pause'|'fail', job, ask?: object }}
 */
function tickSoftAsk(job, { now = Date.now() } = {}) {
  if (job.status !== 'waiting_human' || job.cursor?.phase !== 'soft_ask_keep') {
    return { action: 'wait', job };
  }
  const deadline = job.soft_ask?.deadline_at ? Date.parse(job.soft_ask.deadline_at) : 0;
  if (!deadline || now < deadline) {
    return { action: 'wait', job };
  }

  const policy = job.soft_ask?.continue_policy || 'auto';
  if (policy === 'pause') {
    return { action: 'pause', job };
  }
  if (policy === 'fail') {
    job.status = 'failed';
    const t = currentTarget(job);
    if (t) {
      t.status = 'failed';
      t.error = 'soft_ask_timeout';
    }
    job.updated_at = nowIso();
    return { action: 'fail', job };
  }

  // auto: keep current keep[] or all pool files left as-is → generate
  const t = currentTarget(job);
  job.soft_ask.last_response = { type: 'auto_continue', at: nowIso() };
  job.status = 'running';
  job.cursor.phase = 'generate';
  if (t) t.status = 'generating';
  job.soft_ask.asked_at = null;
  job.soft_ask.deadline_at = null;
  job.updated_at = nowIso();
  return { action: 'continue', job };
}

function advanceToNextTarget(job) {
  const next = (job.cursor.target_index || 0) + 1;
  if (next >= job.targets.length) {
    const anyFail = job.targets.some((t) => t.status === 'failed');
    const anyDone = job.targets.some((t) => t.status === 'done');
    job.status = anyFail && anyDone ? 'partial' : anyFail && !anyDone ? 'failed' : 'done';
    job.cursor.phase = 'done';
    job.cursor.target_index = Math.min(next, job.targets.length - 1);
    job.updated_at = nowIso();
    return { action: 'done', job };
  }
  job.cursor.target_index = next;
  job.cursor.phase = 'search_pool';
  job.status = 'running';
  job.targets[next].status = 'searching';
  job.updated_at = nowIso();
  return { action: 'next_target', job };
}

function albumPathFor(job, target) {
  const owner = job.target_owner_user_id;
  return path.join(
    'uploads',
    'content',
    'media',
    'owners',
    String(owner),
    'listings',
    target.album_slug
  );
}

module.exports = {
  KIND,
  DEFAULT_IMAGE_MODEL,
  createListingBatchJob,
  currentTarget,
  enterSoftAsk,
  applyHumanResponse,
  tickSoftAsk,
  advanceToNextTarget,
  albumPathFor,
  albumSlug,
};
