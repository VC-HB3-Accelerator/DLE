#!/usr/bin/env node
'use strict';

process.stderr.write('backend-consent-hook\n');

function touchesBackendPath(text) {
  return /(?:^|[\s"'`\\/])(?:\.\/)?backend[\\/]/.test(String(text || ''));
}

function evaluate(payload, raw) {
  const fileArgIndex = process.argv.indexOf('--file');
  const fileArg = fileArgIndex >= 0 ? process.argv[fileArgIndex + 1] : '';
  const hay = [
    fileArg,
    payload.file_path,
    payload.filePath,
    payload.path,
    payload.command,
    ...(Array.isArray(payload.files) ? payload.files : []),
    raw,
  ].filter(Boolean).join('\n');
  const consented = process.env.ORCH_BACKEND_CONSENT === '1'
    || /ORCH_BACKEND_CONSENT=1/.test(hay);
  if (touchesBackendPath(hay) && !consented) {
    process.stderr.write('W22: запись в backend/ закрыта без ORCH_BACKEND_CONSENT=1\n');
    process.exit(2);
  }
  process.exit(0);
}

const fileArgIndex = process.argv.indexOf('--file');
if (fileArgIndex >= 0) {
  evaluate({}, '');
} else {
  let raw = '';
  const timer = setTimeout(() => evaluate({}, raw), 300);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    raw += chunk;
  });
  process.stdin.on('end', () => {
    clearTimeout(timer);
    let payload = {};
    try {
      payload = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      payload = { command: raw };
    }
    evaluate(payload, raw);
  });
}
