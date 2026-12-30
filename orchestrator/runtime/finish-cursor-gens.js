'use strict';

/**
 * After Cursor GenerateImage filled slot files — run critic, build retry queue / manifest.
 *
 *   node orchestrator/runtime/finish-cursor-gens.js --album orchestrator/workspace/FINAL-nova340-listing
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { loadEnv } = require('./loadEnv');
const { criticImageFile, MIN_PASS_SCORE } = require('./agents/critic');
const {
  readCursorGenQueue,
  writeCursorGenQueue,
  buildCursorPrompt,
} = require('./cursorImage');

const ORCH = path.resolve(__dirname, '..');

function argVal(args, name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null ? args[i + 1] : def;
}

async function main() {
  loadEnv(path.join(ORCH, '.env'));
  const args = process.argv.slice(2);
  let albumDir = argVal(args, '--album');
  if (!albumDir) throw new Error('Need --album <path>');
  if (!path.isAbsolute(albumDir)) albumDir = path.resolve(process.cwd(), albumDir);

  const visionProvider = process.env.ORCH_VISION_PROVIDER || 'qwen_token';
  let queue = await readCursorGenQueue(albumDir);
  const brand = queue?.brand || 'Unknown';
  const model = queue?.model || 'Unknown';
  const target = { brand, model };

  if (!queue) {
    // synthesize from files on disk
    const { ANGLES, slotFileName, buildCursorGenQueue } = require('./cursorImage');
    queue = buildCursorGenQueue({ target, albumDir, refs: [] });
  }

  const slotsOut = [];
  const retrySlots = [];

  for (const slot of queue.slots) {
    const dest = path.join(albumDir, slot.file);
    if (!fs.existsSync(dest)) {
      slot.status = 'pending';
      retrySlots.push(slot);
      slotsOut.push({
        slot: slot.slot,
        angle: slot.angle,
        file: null,
        status: 'missing',
      });
      console.log(`missing ${slot.file}`);
      continue;
    }
    const st = await fsp.stat(dest);
    const verdict = await criticImageFile(dest, target, slot.angle, { visionProvider });
    console.log(
      `${slot.file} pass=${verdict.pass} score=${verdict.score} geom=${verdict.geometry_ok}`
    );
    if (verdict.pass) {
      slot.status = 'ok';
      slotsOut.push({
        slot: slot.slot,
        angle: slot.angle,
        file: slot.file,
        source_kind: 'cursor_generate_image',
        bytes: st.size,
        critic: verdict,
        attempts: (slot.attempts || 0) + 1,
      });
    } else {
      slot.status = 'pending';
      slot.attempts = (slot.attempts || 0) + 1;
      slot.last_reject = {
        score: verdict.score,
        issues: verdict.issues,
        reasons: verdict.reasons,
      };
      // strengthen prompt on retry
      slot.prompt = `${buildCursorPrompt(target, slot.angle)} RETRY: fix ${(verdict.issues || []).join(',') || 'geometry/text'}. Still NO lettering on body.`;
      if (slot.attempts < (slot.max_retries || 3)) {
        // Soft transport/vision errors: keep file for re-critic; do not force regen.
        const softVision = verdict.soft || (verdict.issues || []).includes('vision_error');
        if (!softVision) {
          retrySlots.push(slot);
          await fsp.unlink(dest).catch(() => {});
        } else {
          slot.status = 'pending_soft';
          retrySlots.push({ ...slot, soft_keep: true });
        }
      }
      slotsOut.push({
        slot: slot.slot,
        angle: slot.angle,
        file: null,
        status: 'critic_reject',
        critic: verdict,
        attempts: slot.attempts,
      });
    }
  }

  queue.slots = queue.slots.map((s) => {
    const updated = retrySlots.find((r) => r.slot === s.slot) || s;
    const ok = slotsOut.find((o) => o.slot === s.slot && o.file);
    if (ok) return { ...s, status: 'ok', attempts: ok.attempts };
    return updated;
  });

  await writeCursorGenQueue(albumDir, queue);

  const wanted = (queue.slots || []).length || 8;
  const photosOk = slotsOut.filter((s) => s.file).length;
  const allPass = photosOk === wanted && slotsOut.every((s) => s.file);
  const manifest = {
    album_slug: path.basename(albumDir),
    brand,
    model,
    package: { photos_wanted: wanted, photos_ok: photosOk, video: false },
    status: allPass ? 'photos_ready' : 'waiting_cursor',
    publish_allowed: allPass,
    gen_backend: 'cursor_generate_image',
    temporary_cursor_bridge: true,
    package_mode: queue.package_mode || null,
    camera_rules: queue.camera_rules || null,
    critic_min_score: MIN_PASS_SCORE,
    slots: slotsOut,
    retry_pending: retrySlots.map((s) => ({
      slot: s.slot,
      file: s.file,
      prompt: s.prompt,
      aspect_ratio: s.aspect_ratio,
      reference_image_paths: s.reference_image_paths,
    })),
    look_here: albumDir,
    updated_at: new Date().toISOString(),
  };
  await fsp.writeFile(path.join(albumDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (retrySlots.length) {
    await fsp.writeFile(
      path.join(albumDir, 'cursor_retry_queue.json'),
      JSON.stringify({ slots: retrySlots }, null, 2)
    );
  } else {
    await fsp.unlink(path.join(albumDir, 'cursor_retry_queue.json')).catch(() => {});
  }

  console.log(JSON.stringify({ status: manifest.status, photos_ok: photosOk, retry: retrySlots.length }, null, 2));
  if (!allPass) process.exit(2);
}

main().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
