'use strict';

/**
 * Perceptual uniqueness for pool photos (average-hash via Python/Pillow).
 * Near-duplicates → keep first (larger file preferred).
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const HASH_PY = `
import sys, json
from PIL import Image

def ahash(path, size=16):
    im = Image.open(path).convert("L").resize((size, size), Image.Resampling.LANCZOS)
    px = list(im.getdata())
    avg = sum(px) / len(px)
    return "".join("1" if p >= avg else "0" for p in px)

def hamming(a, b):
    return sum(x != y for x, y in zip(a, b))

def dims(path):
    im = Image.open(path)
    return list(im.size)

path = sys.argv[1]
out = {"path": path, "ahash": ahash(path), "size": dims(path)}
print(json.dumps(out))
`;

function hashFile(filePath) {
  const r = spawnSync('python3', ['-c', HASH_PY, filePath], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error((r.stderr || r.stdout || 'hash failed').slice(0, 200));
  }
  return JSON.parse(String(r.stdout || '').trim());
}

function hamming(a, b) {
  if (!a || !b || a.length !== b.length) return 999;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n += 1;
  return n;
}

/**
 * @param {{ path: string, bytes?: number }[]} items
 * @param {{ maxDistance?: number }} opts  — default 12 on 16x16 ahash (~near-dup)
 * @returns {{ unique: object[], rejected: object[] }}
 */
function dedupeByAhash(items, { maxDistance = 12, deleteRejected = false } = {}) {
  const scored = [];
  for (const it of items) {
    try {
      const h = hashFile(it.path);
      const [w, ht] = h.size || [0, 0];
      if (w < 400 || ht < 300) {
        scored.push({ ...it, reject: 'too_small_dims', w, h: ht });
        continue;
      }
      scored.push({ ...it, ahash: h.ahash, w, h: ht });
    } catch (e) {
      scored.push({ ...it, reject: `hash_error:${e.message}` });
    }
  }

  // Prefer larger files when choosing survivor of a cluster
  const candidates = scored
    .filter((s) => !s.reject)
    .sort((a, b) => (b.bytes || 0) - (a.bytes || 0));

  const unique = [];
  const rejected = scored.filter((s) => s.reject).map((s) => ({
    path: s.path,
    file: path.basename(s.path),
    reason: s.reject,
  }));

  for (const c of candidates) {
    let dupOf = null;
    for (const u of unique) {
      const d = hamming(c.ahash, u.ahash);
      if (d <= maxDistance) {
        dupOf = { file: path.basename(u.path), distance: d };
        break;
      }
    }
    if (dupOf) {
      rejected.push({
        path: c.path,
        file: path.basename(c.path),
        reason: 'near_duplicate',
        dup_of: dupOf.file,
        distance: dupOf.distance,
      });
      if (deleteRejected) {
        try {
          fs.unlinkSync(c.path);
        } catch {
          /* ignore */
        }
      }
      continue;
    }
    unique.push(c);
  }

  return { unique, rejected };
}

module.exports = { hashFile, hamming, dedupeByAhash };
