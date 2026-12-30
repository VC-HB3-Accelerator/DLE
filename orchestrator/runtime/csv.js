'use strict';

const fs = require('fs');

/** Minimal CSV parser for quoted fields. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n') {
      row.push(cur);
      cur = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) {
    row.push(cur);
    if (row.some((x) => x.trim())) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const o = {};
    headers.forEach((h, idx) => {
      o[h] = cols[idx] != null ? cols[idx] : '';
    });
    return o;
  });
}

function loadCsvFile(absPath) {
  return parseCsv(fs.readFileSync(absPath, 'utf8'));
}

function splitWebsites(raw) {
  return String(raw || '')
    .split(/[;|]/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
}

module.exports = { parseCsv, loadCsvFile, splitWebsites };
