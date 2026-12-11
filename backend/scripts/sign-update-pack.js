#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const {
  SIGNATURE_FORMAT,
  inspectPack,
  readPrivateKey,
  signMetadata,
} = require('../utils/updatePackSignature');

function parseArgs(argv) {
  const values = {};
  for (const arg of argv) {
    const match = arg.match(/^--([a-z-]+)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const packPath = path.resolve(args.pack || '');
  const privateKeyPath = path.resolve(args['private-key'] || '');
  const version = String(args.version || '').trim();
  const keyId = String(args['key-id'] || '').trim();

  if (!args.pack || !args['private-key'] || !version || !keyId) {
    throw new Error(
      'Использование: sign-update-pack.js --pack=PATH --version=VERSION '
      + '--private-key=PATH --key-id=ID'
    );
  }

  const metadata = {
    format: SIGNATURE_FORMAT,
    version,
    ...(await inspectPack(packPath)),
    keyId,
  };
  metadata.signature = signMetadata(metadata, readPrivateKey(privateKeyPath));

  const sidecarPath = `${packPath}.sig.json`;
  fs.writeFileSync(sidecarPath, `${JSON.stringify(metadata, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  process.stdout.write(`${sidecarPath}\n`);
}

main().catch((error) => {
  process.stderr.write(`Ошибка подписи пакета: ${error.message}\n`);
  process.exit(1);
});
