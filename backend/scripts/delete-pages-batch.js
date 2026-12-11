'use strict';

/**
 * Batch delete pages via canonical pageDeleteService.deletePageFully.
 * Override PAGE_IDS or pass --ids 1,2,3
 */

const db = require('../db');
const pageDeleteService = require('../services/pageDeleteService');

function parseIds(argv) {
  const eq = argv.find((a) => a.startsWith('--ids='));
  if (eq) {
    return eq
      .slice('--ids='.length)
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => n > 0);
  }
  const idx = argv.indexOf('--ids');
  if (idx >= 0 && argv[idx + 1]) {
    return String(argv[idx + 1])
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => n > 0);
  }
  return null;
}

const DEFAULT_IDS = [88, 257, 538, 551, 701, 1008, 1038, 1040];

(async () => {
  const pageIds = parseIds(process.argv) || DEFAULT_IDS;
  const deleted = [];
  const errors = [];
  for (const pageId of pageIds) {
    try {
      const result = await pageDeleteService.deletePageFully(pageId);
      if (!result.ok) {
        errors.push({ pageId, error: result.reason || 'failed', detail: result });
        continue;
      }
      deleted.push({
        id: result.page.id,
        slug: result.page.slug,
        mediaDeleted: result.media?.mediaDeleted || 0,
        manualDeleted: result.manualDeleted,
      });
    } catch (e) {
      errors.push({ pageId, error: String(e.message || e) });
    }
  }
  console.log(JSON.stringify({ ok: errors.length === 0, deleted, errors }, null, 2));
  try {
    await db.end?.();
  } catch {
    /* ignore */
  }
  process.exit(errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
