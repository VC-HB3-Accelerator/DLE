/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 *   node scripts/run-contact-parse-propose.js --ids 7083,7085
 */

'use strict';

const contactParsePropose = require('../services/contactParseProposeService');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else out[key] = 'true';
  }
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const args = parseArgs(process.argv);
  const ids = String(args.ids || '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) {
    console.error('Нужен --ids 123,456');
    process.exit(1);
  }

  const run = await contactParsePropose.startRunForUserIds(ids, { trigger: 'cli' });
  console.log(JSON.stringify({ started: run }, null, 2));

  for (let i = 0; i < 120; i += 1) {
    await sleep(1000);
    const cur = await contactParsePropose.getRun(run.id);
    process.stdout.write(
      `\rrun #${cur.id} ${cur.status} ${cur.processed}/${cur.total} proposals=${cur.proposals_count}   `
    );
    if (cur.status === 'done' || cur.status === 'failed') {
      console.log('');
      console.log(JSON.stringify(cur, null, 2));
      const list = await contactParsePropose.listProposals({ runId: cur.id, status: '', limit: 50 });
      console.log(JSON.stringify({ proposals_total: list.total, sample: list.items.slice(0, 10) }, null, 2));
      process.exit(cur.status === 'done' ? 0 : 2);
    }
  }
  console.error('\ntimeout waiting for run');
  process.exit(3);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
