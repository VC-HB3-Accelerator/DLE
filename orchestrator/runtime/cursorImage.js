'use strict';

/**
 * TEMPORARY bridge: Cursor GenerateImage for listing slots.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const {
  CAMERA_RULES,
  ANGLE_HINT,
  MAX_YAW_DEG,
  MAX_PITCH_DEG,
  buildGenPrompt,
} = require('./photoRecipe');

/** Full 8+1 package (legacy / full listing). */
const ANGLES_FULL = [
  'front_mild_diagonal',
  'front',
  'rear_mild_diagonal',
  'side',
  'detail_panel',
  'cabin_dashboard',
  'context_site',
  'alt_mild_diagonal',
];

/**
 * Compact lab package (3–4): dealer camera limits from photoRecipe.
 * yaw ≤15°; pitch ≤15° (almost eye-level).
 */
const ANGLES_COMPACT = [
  'front_mild_diagonal',
  'rear_mild_diagonal',
  'cabin_dashboard',
  'side',
];

function resolveAngles(mode) {
  if (mode === 'full' || mode === '8') return ANGLES_FULL;
  return ANGLES_COMPACT;
}

function slotFileName(slotIndex1, angle) {
  return `${String(slotIndex1).padStart(2, '0')}-${angle}.png`;
}

function buildCursorPrompt(target, angle) {
  return buildGenPrompt(target, angle);
}

function buildCursorGenQueue({
  target,
  albumDir,
  refs = [],
  maxRetries = 3,
  packageMode = 'compact',
} = {}) {
  const angles = resolveAngles(packageMode);
  const refPaths = refs
    .slice(0, 3)
    .map((r) => r.path)
    .filter((p) => p && fs.existsSync(p));

  const slots = angles.map((angle, i) => ({
    slot: i + 1,
    angle,
    file: slotFileName(i + 1, angle),
    dest: path.join(albumDir, slotFileName(i + 1, angle)),
    status: 'pending',
    attempts: 0,
    max_retries: maxRetries,
    prompt: buildCursorPrompt(target, angle),
    aspect_ratio: angle === 'side' || angle === 'context_site' ? '16:9' : '4:3',
    reference_image_paths: refPaths,
  }));

  return {
    version: 3,
    temporary: true,
    tool_id: 'image.generate_cursor',
    backend: 'cursor_generate_image',
    package_mode: packageMode,
    photo_recipe: 'listing-package-8plus1/photo-recipe.md',
    camera_rules: `front/rear yaw≤${MAX_YAW_DEG}°, pitch≤${MAX_PITCH_DEG}°, plus cabin_dashboard`,
    brand: target.brand,
    model: target.model,
    album_dir: albumDir,
    created_at: new Date().toISOString(),
    instructions_ru: [
      'Для каждого slot со status=pending вызови Cursor tool GenerateImage.',
      'description = prompt; filename = file; reference_image_paths; aspect_ratio из слота.',
      'Скопируй результат в dest.',
      'Затем: node orchestrator/runtime/finish-cursor-gens.js --album <album_dir>',
    ],
    slots,
  };
}

async function writeCursorGenQueue(albumDir, queue) {
  const p = path.join(albumDir, 'cursor_gen_queue.json');
  await fsp.mkdir(albumDir, { recursive: true });
  await fsp.writeFile(p, JSON.stringify(queue, null, 2), 'utf8');
  return p;
}

async function readCursorGenQueue(albumDir) {
  const p = path.join(albumDir, 'cursor_gen_queue.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

module.exports = {
  ANGLES: ANGLES_COMPACT,
  ANGLES_FULL,
  ANGLES_COMPACT,
  ANGLE_HINT,
  CAMERA_RULES,
  resolveAngles,
  slotFileName,
  buildCursorPrompt,
  buildCursorGenQueue,
  writeCursorGenQueue,
  readCursorGenQueue,
};
