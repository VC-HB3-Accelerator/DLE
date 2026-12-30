'use strict';

/**
 * Copy keep.json selections from _pool/ → _selected/ (+ optional angle rename).
 *
 *   node orchestrator/runtime/apply-pool-keep.js --album orchestrator/workspace/pool-…
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function argVal(args, name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null ? args[i + 1] : def;
}

async function main() {
  const args = process.argv.slice(2);
  let albumDir = argVal(args, '--album');
  if (!albumDir) throw new Error('--album required');
  if (!path.isAbsolute(albumDir)) albumDir = path.resolve(process.cwd(), albumDir);

  const keepPath = path.join(albumDir, 'keep.json');
  const poolDir = path.join(albumDir, '_pool');
  const selectedDir = path.join(albumDir, '_selected');
  if (!fs.existsSync(keepPath)) throw new Error(`нет ${keepPath}`);
  if (!fs.existsSync(poolDir)) throw new Error(`нет ${poolDir}`);

  const keepDoc = JSON.parse(await fsp.readFile(keepPath, 'utf8'));
  const keep = Array.isArray(keepDoc.keep) ? keepDoc.keep : [];
  if (!keep.length) {
    throw new Error('keep.json: массив keep пуст — отметьте файлы из _pool/');
  }

  await fsp.rm(selectedDir, { recursive: true, force: true });
  await fsp.mkdir(selectedDir, { recursive: true });

  const hints = keepDoc.angle_hints && typeof keepDoc.angle_hints === 'object' ? keepDoc.angle_hints : {};
  const copied = [];
  for (const name of keep) {
    const src = path.join(poolDir, name);
    if (!fs.existsSync(src)) throw new Error(`нет в _pool/: ${name}`);
    const angle = hints[name];
    const destName = angle ? `${String(copied.length + 1).padStart(2, '0')}-${angle}${path.extname(name)}` : name;
    const dest = path.join(selectedDir, destName);
    await fsp.copyFile(src, dest);
    copied.push({ from: name, file: destName, angle: angle || null });
  }

  const selection = {
    brand: keepDoc.brand || null,
    model: keepDoc.model || null,
    selected_at: new Date().toISOString(),
    count: copied.length,
    files: copied,
    publish_allowed: true,
    gen_backend: null,
    note: 'manual keep from internet image pool — generation later',
  };
  await fsp.writeFile(path.join(albumDir, 'selection.json'), JSON.stringify(selection, null, 2));

  console.log(
    JSON.stringify(
      {
        albumDir,
        selectedDir,
        count: copied.length,
        files: copied.map((c) => c.file),
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
