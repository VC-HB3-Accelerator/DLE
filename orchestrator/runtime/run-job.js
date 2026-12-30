'use strict';

/**
 * Local lab orchestrator runner.
 *
 * Contract: CSV model → research refs (site+web+PDF) → i2i ×8 angles → video (mp4|i2v).
 *
 * Usage:
 *   node runtime/run-job.js --csv data/crm-import-oborudovanie-5mln-2026.csv --row 0 --models "NOVA 340"
 *   node runtime/run-job.js --csv ... --row 0 --max-targets 2 --no-video
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { loadEnv } = require('./loadEnv');
const { loadCsvFile } = require('./csv');
const { chatWith, parseJsonLoose, pickProvider } = require('./llm');
const { resolveAdapter } = require('../../backend/services/orchMediaAdapterRegistry');
const { safeFetchBuffer } = require('../../backend/utils/safeHttpFetch');
const { downloadBinary, slugify, extFromUrlOrMime } = require('./http');
const { parseTargetsFromRow } = require('./agents/parser');
const { researchTarget } = require('./agents/research');
const { criticImageFile } = require('./agents/critic');
const { renderPdfPages } = require('./pdfRender');
const { generateWanImage } = require('./wanImage');
const { generateWanI2V } = require('./wanVideo');
const {
  buildCursorGenQueue,
  writeCursorGenQueue,
} = require('./cursorImage');
const { buildGenPrompt } = require('./photoRecipe');

const ROOT = path.resolve(__dirname, '../..');
const ORCH = path.resolve(__dirname, '..');

const ANGLES = [
  'hero_front_quarter',
  'front',
  'rear_quarter',
  'side',
  'detail_brand',
  'cabin_or_ops',
  'context_site',
  'alt_color_or_trim',
];

function argVal(args, name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null ? args[i + 1] : def;
}

function hasFlag(args, name) {
  return args.includes(name);
}

async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true });
}

async function writeJson(p, obj) {
  await ensureDir(path.dirname(p));
  await fsp.writeFile(p, JSON.stringify(obj, null, 2), 'utf8');
}

async function planJob(targets, { chatProvider }) {
  const { content, model } = await chatWith(
    chatProvider,
    [
      {
        role: 'system',
        content:
          'Ты orchestrator. Цель: ref pool → i2i 8 ракурсов → video. JSON: {"run_mode":"execute","steps":[{"id":"","agent_id":"","target":"brand/model","action":""}],"notes":""}',
      },
      {
        role: 'user',
        content: JSON.stringify(
          targets.map((t) => ({ brand: t.brand, model: t.model, websites: t.websites })),
          null,
          2
        ),
      },
    ],
    { json: true }
  );
  return { plan: parseJsonLoose(content) || { steps: [] }, modelUsed: model };
}

function anglePrompt(target, angle) {
  return buildGenPrompt(target, angle);
}

function mediaRouteFromEnv(role, providerName) {
  const model = role === 'video_gen'
    ? process.env.QWEN_VIDEO_MODEL
    : process.env.QWEN_IMAGE_MODEL;
  if (!model) {
    const error = new Error(`${role}: model must be provided by router/env`);
    error.code = 'ROUTE_UNAVAILABLE';
    throw error;
  }
  const provider = pickProvider(providerName);
  const adapter = resolveAdapter({ role, model });
  return {
    role,
    provider: `env:${providerName}`,
    orchProviderName: providerName,
    connectionId: `env:${providerName}`,
    keyType: providerName,
    apiKey: provider.apiKey,
    baseUrl: provider.baseUrl,
    model,
    capability: role === 'video_gen' ? 'video' : 'image',
    adapter,
    endpoint: adapter.endpoint,
    source: 'lab:env',
  };
}

async function collectRefPool(target, research, albumDir, ctx, push) {
  const refs = [];
  const picks = [...(research.data.picks || [])].sort(
    (a, b) => (Number(b.confidence) || 0) - (Number(a.confidence) || 0)
  );

  // 1) Web / site downloads (cap size — huge files break i2i/VL)
  for (const pick of picks.slice(0, 14)) {
    if (refs.length >= 6) break;
    if (!pick?.url) continue;
    const ext = extFromUrlOrMime(pick.url, '');
    const dest = path.join(albumDir, `_ref-${refs.length}${ext}`);
    try {
      const dl = await downloadBinary(pick.url, dest, { maxBytes: 12 * 1024 * 1024 });
      if (dl.bytes < 12000 || dl.bytes > 6 * 1024 * 1024) {
        await fsp.unlink(dest).catch(() => {});
        continue;
      }
      refs.push({
        path: dest,
        source_url: pick.url,
        source_kind: 'web_ref',
        bytes: dl.bytes,
      });
      push({ agent: 'fetcher', status: 'ok', summary: `ref ${path.basename(dest)} ${dl.bytes}b` });
    } catch (e) {
      push({ agent: 'fetcher', status: 'fail', summary: `ref ${pick.url}: ${e.message}` });
    }
  }

  // 2) PDF booklet embeds as refs
  const pdfUrls = [...new Set(research.data.pdfs || [])].slice(0, 4);
  for (const pdfUrl of pdfUrls) {
    if (refs.length >= 8) break;
    try {
      const pdfPath = path.join(albumDir, `_src-pdf-${refs.length}.pdf`);
      const fetched = await safeFetchBuffer(pdfUrl, {
        timeoutMs: 60000,
        maxBytes: 12 * 1024 * 1024,
        maxRedirects: 3,
        allowedContentTypes: ['application/pdf', 'application/octet-stream'],
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      const buf = fetched.body;
      const ct = String(fetched.contentType || '');
      if (!/pdf/i.test(ct) && buf.slice(0, 4).toString() !== '%PDF') {
        push({ agent: 'fetcher', status: 'skip', summary: `not pdf ${pdfUrl}` });
        continue;
      }
      await fsp.writeFile(pdfPath, buf);
      const pages = await renderPdfPages(pdfPath, path.join(albumDir, `_pdf_refs_${refs.length}`), {
        maxPages: 12,
      });
      const usable = pages
        .map((p) => ({ path: p, source_url: pdfUrl, bytes: fs.statSync(p).size }))
        .filter((p) => p.bytes >= 40000)
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 4);
      for (const u of usable) {
        if (refs.length >= 8) break;
        const dest = path.join(albumDir, `_ref-${refs.length}${path.extname(u.path) || '.jpg'}`);
        await fsp.copyFile(u.path, dest);
        refs.push({
          path: dest,
          source_url: u.source_url,
          source_kind: 'pdf_ref',
          bytes: u.bytes,
        });
      }
      push({
        agent: 'pdf',
        status: 'ok',
        summary: `pdf refs +${usable.length} from ${pdfUrl} (${buf.length}b)`,
      });
    } catch (e) {
      push({ agent: 'pdf', status: 'fail', summary: `${pdfUrl}: ${e.message}` });
    }
  }

  // Soft identity check — skip huge files (VL hangs / costly)
  for (const ref of refs) {
    if (ref.bytes > 2.5 * 1024 * 1024) {
      ref.critic = { pass: true, soft: true, score: 0.5, reasons: ['skip_vl_large_ref'] };
      continue;
    }
    const verdict = await criticImageFile(ref.path, target, 'unknown', {
      visionProvider: ctx.visionProvider,
    });
    ref.critic = verdict;
    if (!verdict.pass && !verdict.soft) {
      push({
        agent: 'critic',
        status: 'warn',
        summary: `ref weak ${path.basename(ref.path)}: ${(verdict.reasons || []).join(',')}`,
      });
    }
  }

  // Prefer mid-size refs for i2i (base64 limits); demote failed identity
  const ranked = [...refs].sort((a, b) => {
    const score = (r) => {
      let s = 0;
      if (r.bytes >= 40000 && r.bytes <= 2.2 * 1024 * 1024) s += 5;
      else if (r.bytes <= 4 * 1024 * 1024) s += 2;
      if (r.critic?.pass || r.critic?.soft) s += 2;
      if (r.critic && !r.critic.pass && !r.critic.soft) s -= 4;
      if (r.source_kind === 'web_ref') s += 1;
      return s;
    };
    return score(b) - score(a);
  });

  push({
    agent: 'research',
    status: 'ok',
    summary: `ref_pool=${ranked.length} primary=${ranked[0] ? path.basename(ranked[0].path) : 'none'}`,
  });
  return ranked;
}

async function processTarget(target, ctx) {
  const albumSlug = slugify(`${target.brand}-${target.model}`);
  const albumDir = path.join(ctx.jobDir, 'listings', albumSlug);
  await ensureDir(albumDir);

  const stepLog = [];
  const push = (x) => {
    stepLog.push({ ...x, at: new Date().toISOString() });
    console.log(`[${albumSlug}] ${x.agent || x.tool}: ${x.summary || x.status}`);
  };

  const research = await researchTarget(target, {
    chatProvider: ctx.chatProvider,
    maxPages: ctx.maxPages,
  });
  push({ agent: 'research', status: research.status, summary: research.summary });
  await writeJson(path.join(albumDir, 'research.json'), research);

  const refs = await collectRefPool(target, research, albumDir, ctx, push);
  await writeJson(
    path.join(albumDir, 'refs.json'),
    refs.map((r) => ({
      file: path.basename(r.path),
      source_url: r.source_url,
      source_kind: r.source_kind,
      bytes: r.bytes,
      critic: r.critic || null,
    }))
  );

  if (!refs.length) {
    const blocked = {
      album_slug: albumSlug,
      brand: target.brand,
      model: target.model,
      target_owner_user_id: ctx.targetOwnerId,
      package: { photos_wanted: 8, photos_ok: 0, video: false },
      status: 'blocked_ask',
      reason: 'no_ref_pool',
      slots: [],
      video: null,
      created_at: new Date().toISOString(),
      lab: true,
      note: 'No reference images found (site+web+pdf). Do not t2i named model without ref.',
    };
    await writeJson(path.join(albumDir, 'manifest.json'), blocked);
    await writeJson(path.join(albumDir, 'steps.json'), stepLog);
    push({ agent: 'acceptor', status: 'blocked_ask', summary: 'no refs' });
    return { albumSlug, albumDir, manifest: blocked, stepLog };
  }

  const primaryRef = refs[0];
  const slots = [];
  const maxRetries = Number(process.env.ORCH_IMAGE_RETRIES || 3);
  const genBackend = ctx.genBackend || 'wan';

  // TEMPORARY: Cursor GenerateImage — queue for IDE agent, do not Wan
  if (ctx.allowGenerate && genBackend === 'cursor') {
    const queue = buildCursorGenQueue({
      target,
      albumDir,
      refs,
      maxRetries,
    });
    const queuePath = await writeCursorGenQueue(albumDir, queue);
    push({
      agent: 'image',
      status: 'waiting_cursor',
      summary: `cursor queue ${queue.slots.length} slots → ${queuePath}`,
    });
    const manifest = {
      album_slug: albumSlug,
      brand: target.brand,
      model: target.model,
      target_owner_user_id: ctx.targetOwnerId,
      package: { photos_wanted: 8, photos_ok: 0, video: false },
      status: 'waiting_cursor',
      publish_allowed: false,
      gen_backend: 'cursor_generate_image',
      temporary_cursor_bridge: true,
      refs_used: refs.length,
      slots: queue.slots.map((s) => ({
        slot: s.slot,
        angle: s.angle,
        file: null,
        status: 'pending',
        prompt: s.prompt,
      })),
      video: null,
      cursor_gen_queue: path.basename(queuePath),
      next:
        'Cursor agent: image.generate_cursor per slot, then node orchestrator/runtime/finish-cursor-gens.js --album ' +
        albumDir,
      created_at: new Date().toISOString(),
      lab: true,
    };
    await writeJson(path.join(albumDir, 'manifest.json'), manifest);
    await writeJson(path.join(albumDir, 'steps.json'), stepLog);
    await writeJson(path.join(albumDir, 'acceptor.json'), {
      pass: false,
      status: 'waiting_cursor',
      publish_allowed: false,
    });
    return { albumSlug, albumDir, manifest, stepLog };
  }

  for (let i = 0; i < 8; i++) {
    const angle = ANGLES[i];
    const slotName = `${String(i + 1).padStart(2, '0')}-${angle}`;
    const dest = path.join(albumDir, `${slotName}.png`);
    const ref = refs[Math.min(i, refs.length - 1)] || primaryRef;

    if (!ctx.allowGenerate) {
      const ext = path.extname(ref.path) || '.jpg';
      const out = path.join(albumDir, `${slotName}${ext}`);
      await fsp.copyFile(ref.path, out);
      slots.push({
        slot: i + 1,
        angle,
        file: path.basename(out),
        source_kind: 'download_only',
        source_url: ref.source_url,
        ref_file: path.basename(ref.path),
        bytes: ref.bytes,
      });
      push({ agent: 'fetcher', status: 'ok', summary: `${slotName} download-only` });
      continue;
    }

    let placed = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const attemptRef =
        refs[(i + attempt - 1) % refs.length] || ref;
      try {
        const useUrl =
          attemptRef.bytes > 2.2 * 1024 * 1024 &&
          attemptRef.source_url &&
          /^https?:\/\//i.test(attemptRef.source_url);
        const dl = await generateWanImage(anglePrompt(target, angle), dest, {
          route: ctx.imageRoute,
          refPath: useUrl ? null : attemptRef.path,
          refUrl: useUrl ? attemptRef.source_url : null,
        });
        const verdict = await criticImageFile(dest, target, angle, {
          visionProvider: ctx.visionProvider,
        });
        push({
          agent: 'image+critic',
          status: verdict.pass ? 'ok' : 'reject',
          summary: `${slotName} try=${attempt} score=${verdict.score} geom=${verdict.geometry_ok}`,
        });
        if (verdict.pass) {
          placed = {
            slot: i + 1,
            angle,
            file: path.basename(dest),
            source_kind: 'i2i_from_ref',
            source_url: attemptRef.source_url,
            ref_file: path.basename(attemptRef.path),
            bytes: dl.bytes,
            critic: verdict,
            attempts: attempt,
          };
          break;
        }
        await fsp.unlink(dest).catch(() => {});
        lastErr = `critic_reject score=${verdict.score} ${(verdict.issues || []).join(',')}`;
      } catch (e) {
        lastErr = e.message;
        push({
          agent: 'image',
          status: 'fail',
          summary: `${slotName} try=${attempt}: ${e.message}`,
        });
      }
    }

    if (placed) {
      slots.push(placed);
    } else {
      slots.push({
        slot: i + 1,
        angle,
        file: null,
        status: 'failed',
        reason: lastErr || 'critic_reject_all_retries',
      });
      push({
        agent: 'image',
        status: 'fail',
        summary: `${slotName} exhausted ${maxRetries} retries`,
      });
    }
  }

  // Video: prefer fetched mp4, else i2v from hero
  let video = null;
  const videoCandidates = (research.data.videos || []).filter((u) => /\.mp4(\?|$)/i.test(u));
  if (videoCandidates.length) {
    const vUrl = videoCandidates[0];
    try {
      const dest = path.join(albumDir, `video-listing${extFromUrlOrMime(vUrl, 'video/mp4')}`);
      const dl = await downloadBinary(vUrl, dest, { maxBytes: 80 * 1024 * 1024 });
      video = {
        file: path.basename(dest),
        source_url: vUrl,
        source_kind: 'web_mp4',
        bytes: dl.bytes,
      };
      push({ agent: 'video', status: 'ok', summary: `mp4 ${video.file}` });
    } catch (e) {
      push({ agent: 'video', status: 'fail', summary: `mp4: ${e.message}` });
    }
  }

  if (!video && ctx.allowVideo && ctx.allowGenerate) {
    const hero = slots.find((s) => s.file);
    if (hero) {
      const heroPath = path.join(albumDir, hero.file);
      const dest = path.join(albumDir, 'video-listing.mp4');
      try {
        const prompt = `Short photorealistic product clip of ${target.brand} ${target.model}, slow camera move, keep machine identity from the first frame, outdoor field or yard, no text overlay, no watermark`;
        const videoRoute = ctx.videoRoute
          || mediaRouteFromEnv('video_gen', ctx.videoProvider);
        const dl = await generateWanI2V(prompt, dest, {
          route: videoRoute,
          refPath: heroPath,
          duration: 5,
        });
        video = {
          file: path.basename(dest),
          source_kind: 'i2v_from_hero',
          source_url: hero.source_url || null,
          hero_file: hero.file,
          bytes: dl.bytes,
        };
        push({ agent: 'video', status: 'ok', summary: `i2v ${video.file} ${dl.bytes}b` });
      } catch (e) {
        push({ agent: 'video', status: 'need_input', summary: `i2v failed: ${e.message}` });
      }
    } else {
      push({ agent: 'video', status: 'need_input', summary: 'no hero for i2v' });
    }
  } else if (!video && !ctx.allowVideo) {
    push({ agent: 'video', status: 'skip', summary: '--no-video' });
  }

  const photosOk = slots.filter((s) => s.file && s.critic?.pass !== false).length;
  const photosWeak = slots.filter((s) => s.file && s.critic && !s.critic.pass).length;
  const usedI2i = slots.some((s) => s.source_kind === 'i2i_from_ref');
  const allSlotsPass = slots.length === 8 && slots.every((s) => s.file && s.critic?.pass);
  const manifest = {
    album_slug: albumSlug,
    brand: target.brand,
    model: target.model,
    target_owner_user_id: ctx.targetOwnerId,
    package: { photos_wanted: 8, photos_ok: photosOk, video: Boolean(video) },
    status: allSlotsPass
      ? video
        ? 'ready_generated'
        : 'photos_ready'
      : photosOk >= 1
        ? 'partial_generated'
        : 'failed',
    refs_used: refs.length,
    photos_weak: photosWeak,
    slots,
    video,
    title_suggestion: `${target.brand} ${target.model}`,
    created_at: new Date().toISOString(),
    lab: true,
    note: 'Own generated listing photos. Do not publish author stock as listing media. Ingest to VDS needs explicit OK.',
  };

  await writeJson(path.join(albumDir, 'manifest.json'), manifest);
  await writeJson(path.join(albumDir, 'steps.json'), stepLog);

  const acceptor = {
    pass: allSlotsPass,
    photos_ok: photosOk,
    photos_weak: photosWeak,
    video: Boolean(video),
    album_dir: albumDir,
    status: manifest.status,
    publish_allowed: allSlotsPass,
  };
  await writeJson(path.join(albumDir, 'acceptor.json'), acceptor);
  push({ agent: 'acceptor', status: acceptor.pass ? 'ok' : 'partial', summary: JSON.stringify(acceptor) });

  return { albumSlug, albumDir, manifest, stepLog };
}

async function main() {
  loadEnv(path.join(ORCH, '.env'));

  const args = process.argv.slice(2);
  const csvRel = argVal(args, '--csv', 'data/crm-import-oborudovanie-5mln-2026.csv');
  const rowIdx = Number(argVal(args, '--row', '0'));
  const maxTargets = Number(argVal(args, '--max-targets', '1'));
  const modelsArg = argVal(args, '--models', '');
  const focusModels = modelsArg
    ? modelsArg.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const runMode = argVal(args, '--run-mode', process.env.ORCH_RUN_MODE || 'execute');
  const chatProvider = process.env.ORCH_CHAT_PROVIDER || 'deepseek';
  const visionProvider = process.env.ORCH_VISION_PROVIDER || 'qwen_token';
  const targetOwnerId = Number(process.env.ORCH_TARGET_OWNER_USER_ID || 149);

  const csvPath = path.isAbsolute(csvRel) ? csvRel : path.join(ROOT, csvRel);
  if (!fs.existsSync(csvPath)) throw new Error(`CSV not found: ${csvPath}`);

  const rows = loadCsvFile(csvPath);
  if (!rows[rowIdx]) throw new Error(`No CSV row ${rowIdx}`);

  const jobId = `job-${new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)}-r${rowIdx}`;
  const jobDir = path.join(ORCH, 'workspace', jobId);
  await ensureDir(jobDir);

  console.log('=== ORCHESTRATOR LAB ===');
  console.log({ jobId, csvPath, rowIdx, runMode, chatProvider, visionProvider, targetOwnerId });

  const row = rows[rowIdx];
  const parsed = await parseTargetsFromRow(row, { chatProvider, focusModels });
  let targets = parsed.targets;
  if (focusModels.length) {
    targets = targets.filter((t) =>
      focusModels.some(
        (m) =>
          t.model.toLowerCase().includes(m.toLowerCase()) ||
          m.toLowerCase().includes(t.model.toLowerCase())
      )
    );
  }
  targets = targets.slice(0, maxTargets);

  await writeJson(path.join(jobDir, 'parser.json'), parsed);
  await writeJson(path.join(jobDir, 'targets.json'), { targets });

  if (!targets.length) {
    console.error('No targets after parser. Check CSV row / --models');
    process.exit(2);
  }

  const planned = await planJob(targets, { chatProvider });
  await writeJson(path.join(jobDir, 'plan.json'), planned);

  if (runMode === 'ask' || runMode === 'plan') {
    console.log('run_mode=', runMode, '— stopping after plan. Re-run with --run-mode execute');
    console.log(JSON.stringify({ targets, plan: planned.plan }, null, 2));
    return;
  }

  const results = [];
  const genBackend = argVal(args, '--gen-backend', process.env.ORCH_GEN_BACKEND || 'wan');
  const allowGenerate = !hasFlag(args, '--download-only');
  const allowVideo = !hasFlag(args, '--no-video');
  const imageRoute = allowGenerate && genBackend === 'wan'
    ? mediaRouteFromEnv('image_gen', visionProvider)
    : null;
  const videoProvider = process.env.ORCH_VIDEO_PROVIDER || visionProvider;
  for (const t of targets) {
    const r = await processTarget(t, {
      jobDir,
      chatProvider,
      visionProvider,
      targetOwnerId,
      maxPages: 8,
      allowGenerate,
      allowVideo,
      genBackend,
      imageRoute,
      videoRoute: null,
      videoProvider,
    });
    results.push(r);
  }

  const jobOut = {
    id: jobId,
    kind: 'listing_media_package',
    status: results.every((r) => !['failed', 'blocked_ask'].includes(r.manifest.status))
      ? 'done'
      : 'partial',
    run_mode: runMode,
    target_owner_user_id: targetOwnerId,
    contract: 'ref→i2i×8 + video(mp4|i2v)',
    results: results.map((r) => ({
      album_slug: r.albumSlug,
      status: r.manifest.status,
      photos_ok: r.manifest.package.photos_ok,
      video: r.manifest.package.video,
      dir: r.albumDir,
    })),
    finished_at: new Date().toISOString(),
  };
  await writeJson(path.join(jobDir, 'job.json'), jobOut);
  console.log('=== DONE ===');
  console.log(JSON.stringify(jobOut, null, 2));
}

main().catch((e) => {
  console.error('FATAL', e.message);
  if (e.data) console.error(JSON.stringify(e.data).slice(0, 500));
  process.exit(1);
});
