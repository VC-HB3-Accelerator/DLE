'use strict';

/**
 * Lab helper: fetch a few identity refs for brand/model into album/_refs
 * and write compact cursor_gen_queue.json
 *
 * node orchestrator/runtime/prepare-compact-album.js \
 *   --brand "Ростсельмаш" --model "VECTOR 410" --website "https://rostselmash.com/"
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { fetchText, extractImageUrls, downloadBinary, slugify } = require('./http');
const { chatWith, parseJsonLoose } = require('./llm');
const { loadEnv } = require('./loadEnv');
const { buildCursorGenQueue, writeCursorGenQueue } = require('./cursorImage');

const ORCH = path.resolve(__dirname, '..');

function argVal(args, name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null ? args[i + 1] : def;
}

async function suggestUrls(brand, model, websites, chatProvider) {
  const { content } = await chatWith(
    chatProvider,
    [
      {
        role: 'system',
        content:
          'JSON {"pages":["https://..."],"image_urls":["https://..."]}. Real product pages/images for this brand+model only. Prefer manufacturer site.',
      },
      {
        role: 'user',
        content: `brand=${brand}\nmodel=${model}\nsites=${(websites || []).join(', ')}`,
      },
    ],
    { json: true, maxTokens: 1200 }
  );
  const p = parseJsonLoose(content) || {};
  return {
    pages: Array.isArray(p.pages) ? p.pages.filter((u) => /^https?:/i.test(u)) : [],
    image_urls: Array.isArray(p.image_urls) ? p.image_urls.filter((u) => /^https?:/i.test(u)) : [],
  };
}

async function probeDownload(url, dest) {
  const dl = await downloadBinary(url, dest, { maxBytes: 5 * 1024 * 1024, timeoutMs: 40000 });
  if (dl.bytes < 35000 || dl.bytes > 2800000) {
    await fsp.unlink(dest).catch(() => {});
    return null;
  }
  return { path: dest, source_url: url, bytes: dl.bytes };
}

async function main() {
  loadEnv(path.join(ORCH, '.env'));
  const args = process.argv.slice(2);
  const brand = argVal(args, '--brand');
  const model = argVal(args, '--model');
  const website = argVal(args, '--website', '');
  if (!brand || !model) throw new Error('--brand and --model required');
  const chatProvider = process.env.ORCH_CHAT_PROVIDER || 'deepseek';
  const slug = slugify(`${brand}-${model}`);
  const albumDir = path.join(ORCH, 'workspace', `compact-${slug}`);
  const refsDir = path.join(albumDir, '_refs');
  await fsp.mkdir(refsDir, { recursive: true });

  const suggested = await suggestUrls(brand, model, website ? [website] : [], chatProvider);
  const seeds = [...new Set([website, ...suggested.pages].filter(Boolean))].slice(0, 4);
  const imgHints = [...suggested.image_urls];

  for (const page of seeds) {
    try {
      const got = await fetchText(page);
      if (!got.ok) continue;
      const imgs = extractImageUrls(got.text, got.url);
      for (const u of imgs) {
        if (/logo|icon|flag|sprite/i.test(u)) continue;
        imgHints.push(u);
      }
    } catch (e) {
      console.log('page fail', page, e.message.slice(0, 60));
    }
  }

  const refs = [];
  const tried = new Set();
  for (const u of imgHints) {
    if (refs.length >= 3) break;
    if (!u || tried.has(u)) continue;
    tried.add(u);
    try {
      const dest = path.join(refsDir, `ref-${refs.length}.jpg`);
      const got = await probeDownload(u, dest);
      if (got) {
        refs.push(got);
        console.log('ref', got.bytes, u.slice(0, 100));
      }
    } catch (e) {
      console.log('img fail', e.message.slice(0, 50));
    }
  }

  const target = { brand, model, websites: website ? [website] : [] };
  const queue = buildCursorGenQueue({
    target,
    albumDir,
    refs,
    packageMode: 'compact',
  });
  const qp = await writeCursorGenQueue(albumDir, queue);
  await fsp.writeFile(
    path.join(albumDir, 'refs.json'),
    JSON.stringify(
      refs.map((r) => ({ file: path.basename(r.path), url: r.source_url, bytes: r.bytes })),
      null,
      2
    )
  );
  await fsp.writeFile(
    path.join(albumDir, 'target.json'),
    JSON.stringify({ brand, model, website, slug, albumDir }, null, 2)
  );
  console.log(
    JSON.stringify(
      {
        albumDir,
        slug,
        refs: refs.length,
        queue: qp,
        slots: queue.slots.map((s) => ({ slot: s.slot, angle: s.angle, file: s.file })),
      },
      null,
      2
    )
  );
  if (!refs.length) {
    console.warn('WARN: no refs — gen will be identity-weak');
  }
}

main().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
