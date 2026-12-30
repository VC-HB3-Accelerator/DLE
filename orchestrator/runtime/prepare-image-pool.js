'use strict';

/**
 * Research v2: internet image search → album/_pool/ → manual keep.json → apply-pool-keep.
 * NO generation in this step.
 *
 *   node orchestrator/runtime/prepare-image-pool.js \
 *     --brand "КАМАЗ" --model "65115" --limit 16
 *
 * Then edit keep.json and run:
 *   node orchestrator/runtime/apply-pool-keep.js --album <albumDir>
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { loadEnv } = require('./loadEnv');
const { downloadBinary, slugify, extFromUrlOrMime } = require('./http');
const { searchInternetImages, buildSearchQuery } = require('./imageSearch');
const { rejectWatermarkUrl, criticWatermarkFile } = require('./watermarkFilter');
const { dedupeByAhash } = require('./imageDedupe');
const { chatWith, parseJsonLoose } = require('./llm');

const ORCH = path.resolve(__dirname, '..');

function argVal(args, name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null ? args[i + 1] : def;
}

function hasFlag(args, name) {
  return args.includes(name);
}

async function probeDownload(url, dest) {
  const dl = await downloadBinary(url, dest, { maxBytes: 8 * 1024 * 1024, timeoutMs: 45000 });
  // reject tiny / muddy catalog thumbs
  if (dl.bytes < 90000 || dl.bytes > 7.5 * 1024 * 1024) {
    await fsp.unlink(dest).catch(() => {});
    return null;
  }
  return { path: dest, source_url: url, bytes: dl.bytes };
}

function rejectBadListingUrl(url, model) {
  const u = String(url || '').toLowerCase();
  const m = String(model || '').toLowerCase();
  // 65115 listing = dump truck; skip chassis/tractor teasers
  if (/65115/.test(m) || /самосвал|samosval|dump/i.test(m)) {
    if (/tyagach|тягач|shassi|chassis|шасси(?!.*самосвал)/i.test(u)) {
      return { ok: false, reason: 'wrong_variant_url' };
    }
  }
  if (/hdpic\.club/i.test(u) && /tyagach|salon|wallpaper/i.test(u)) {
    // wallpaper/salon farms — often wrong crop; salon ok if model cabin wanted later
    if (/tyagach/i.test(u)) return { ok: false, reason: 'wrong_variant_url' };
  }
  return { ok: true };
}

async function main() {
  loadEnv(path.join(ORCH, '.env'));
  const args = process.argv.slice(2);
  const brand = argVal(args, '--brand');
  const model = argVal(args, '--model');
  const extra = argVal(args, '--extra', '');
  const limit = Number(argVal(args, '--limit', '16')) || 16;
  const albumArg = argVal(args, '--album', null);
  const noWmVision = hasFlag(args, '--no-wm-vision');
  const visionProvider = process.env.ORCH_VISION_PROVIDER || 'qwen_token';
  if (!brand || !model) throw new Error('--brand and --model required');

  // Bias search away from stock watermark farms
  const cleanExtra = [extra, '-shutterstock', '-depositphotos', '-getty', '-alamy', '-dreamstime']
    .filter(Boolean)
    .join(' ');
  const query = buildSearchQuery(brand, model, cleanExtra);
  const slug = slugify(`${brand}-${model}`);
  const albumDir = albumArg
    ? path.isAbsolute(albumArg)
      ? albumArg
      : path.resolve(process.cwd(), albumArg)
    : path.join(ORCH, 'workspace', `pool-${slug}`);
  const poolDir = path.join(albumDir, '_pool');
  // fresh pool each run
  await fsp.rm(poolDir, { recursive: true, force: true });
  await fsp.mkdir(poolDir, { recursive: true });

  console.log(JSON.stringify({ step: 'search', query, limit, wm_vision: !noWmVision }, null, 2));
  const search = await searchInternetImages(query, { limit: Math.max(limit * 3, 40) });
  console.log(JSON.stringify({ engines: search.engines, hit_urls: search.hits.length }, null, 2));

  const pool = [];
  const rejected = [];
  const tried = new Set();
  let idx = 1;
  for (const hit of search.hits) {
    if (pool.length >= limit * 2) break; // overfetch then dedupe down to limit
    const url = hit.url;
    if (!url || tried.has(url)) continue;
    tried.add(url);

    const urlGate = rejectWatermarkUrl(url);
    if (!urlGate.ok) {
      rejected.push({ url: url.slice(0, 120), reason: urlGate.reason });
      console.log('skip_wm_url', urlGate.reason, url.slice(0, 80));
      continue;
    }
    const variantGate = rejectBadListingUrl(url, model);
    if (!variantGate.ok) {
      rejected.push({ url: url.slice(0, 120), reason: variantGate.reason });
      console.log('skip_variant', variantGate.reason, url.slice(0, 80));
      continue;
    }

    const ext = extFromUrlOrMime(url, 'image/jpeg') || '.jpg';
    const name = `${String(idx).padStart(2, '0')}${ext.startsWith('.') ? ext : `.${ext}`}`;
    const dest = path.join(poolDir, name);
    try {
      const got = await probeDownload(url, dest);
      if (!got) {
        console.log('skip_size', url.slice(0, 100));
        continue;
      }

      if (!noWmVision) {
        const wm = await criticWatermarkFile(dest, {
          visionProvider,
          chatWith,
          parseJsonLoose,
        });
        if (!wm.pass) {
          await fsp.unlink(dest).catch(() => {});
          rejected.push({
            url: url.slice(0, 120),
            reason: 'vision_watermark',
            details: (wm.reasons || []).slice(0, 2),
          });
          console.log('skip_wm_vision', (wm.reasons || [])[0] || 'watermark', url.slice(0, 70));
          continue;
        }
      }

      pool.push({
        file: name,
        path: dest,
        url,
        engine: hit.engine || null,
        bytes: got.bytes,
        watermark_checked: !noWmVision,
      });
      console.log('pool', name, got.bytes, hit.engine, url.slice(0, 90));
      idx += 1;
    } catch (e) {
      console.log('skip', e.message.slice(0, 60), url.slice(0, 80));
    }
  }

  // Unique only (perceptual near-dup drop)
  const { unique, rejected: dupRejected } = dedupeByAhash(pool, {
    maxDistance: 12,
    deleteRejected: true,
  });
  for (const d of dupRejected) {
    rejected.push({ url: d.file, reason: d.reason, details: d });
    console.log('skip_dup', d.reason, d.file, d.dup_of || '');
  }

  // Renumber survivors via temp names (avoid clobber)
  const staged = [];
  let n = 1;
  for (const u of unique) {
    if (staged.length >= limit) {
      await fsp.unlink(u.path).catch(() => {});
      continue;
    }
    const ext = path.extname(u.path) || '.jpg';
    const tmpName = `__tmp_${String(n).padStart(2, '0')}${ext}`;
    const tmpPath = path.join(poolDir, tmpName);
    await fsp.rename(u.path, tmpPath).catch(async () => {
      await fsp.copyFile(u.path, tmpPath);
      await fsp.unlink(u.path).catch(() => {});
    });
    staged.push({
      tmpPath,
      file: `${String(n).padStart(2, '0')}${ext}`,
      url: u.url,
      engine: u.engine || null,
      bytes: u.bytes,
      watermark_checked: u.watermark_checked,
    });
    n += 1;
  }
  // remove any non-tmp leftovers
  for (const f of await fsp.readdir(poolDir)) {
    if (!f.startsWith('__tmp_')) await fsp.unlink(path.join(poolDir, f)).catch(() => {});
  }
  const finalPool = [];
  for (const s of staged) {
    const finalPath = path.join(poolDir, s.file);
    await fsp.rename(s.tmpPath, finalPath);
    finalPool.push({
      file: s.file,
      url: s.url,
      engine: s.engine,
      bytes: s.bytes,
      watermark_checked: s.watermark_checked,
      unique: true,
    });
  }

  const keepStub = {
    brand,
    model,
    query,
    instruction_ru:
      'Пул: без водяных знаков + без near-dup. Отметьте keep[] из _pool/. Генерация ВЫКЛ.',
    keep: [],
    drop: [],
    angle_hints: {},
  };

  await fsp.writeFile(
    path.join(albumDir, 'pool_manifest.json'),
    JSON.stringify(
      {
        brand,
        model,
        query,
        created_at: new Date().toISOString(),
        engines: search.engines,
        pool: finalPool,
        rejected: rejected.slice(0, 60),
        contract: 'internet_images_unique_no_watermark_manual_keep',
      },
      null,
      2
    )
  );
  const keepPath = path.join(albumDir, 'keep.json');
  // always refresh stub fields but preserve keep if user already filled
  if (fs.existsSync(keepPath)) {
    try {
      const prev = JSON.parse(await fsp.readFile(keepPath, 'utf8'));
      if (Array.isArray(prev.keep) && prev.keep.length) {
        keepStub.keep = prev.keep.filter((name) => finalPool.some((p) => p.file === name));
      }
    } catch {
      /* ignore */
    }
  }
  await fsp.writeFile(keepPath, JSON.stringify(keepStub, null, 2));
  await fsp.writeFile(
    path.join(albumDir, 'target.json'),
    JSON.stringify({ brand, model, websites: [] }, null, 2)
  );
  await fsp.writeFile(
    path.join(albumDir, 'README_POOL.ru.md'),
    `# Пул фото: ${brand} ${model}

Фильтр: без водяных знаков + **уникальные** (ahash de-dup).

1. Смотрите \`_pool/\` (${finalPool.length} шт.).
2. \`keep.json\` → массив \`keep\`.
3. \`node orchestrator/runtime/apply-pool-keep.js --album ${albumDir}\`
`
  );

  console.log(
    JSON.stringify(
      {
        albumDir,
        pool_count: finalPool.length,
        rejected: rejected.length,
        keep_json: keepPath,
        next: `отредактируйте keep.json → node orchestrator/runtime/apply-pool-keep.js --album ${albumDir}`,
      },
      null,
      2
    )
  );
  if (!finalPool.length) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
