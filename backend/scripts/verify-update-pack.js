#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const {
  SIGNATURE_FORMAT,
  readPublicKey,
  verifyPackFile,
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
  if (!args.pack || !args.signature || !args['public-key']) {
    throw new Error(
      'Использование: verify-update-pack.js --pack=PATH '
      + '--signature=PATH --public-key=PATH'
    );
  }

  const packPath = path.resolve(args.pack);
  const signaturePath = path.resolve(args.signature);
  const publicKeyPath = path.resolve(args['public-key']);
  const metadata = JSON.parse(fs.readFileSync(signaturePath, 'utf8'));

  if (metadata.format !== SIGNATURE_FORMAT) {
    throw new Error('Неизвестный формат подписи пакета обновления');
  }
  await verifyPackFile({
    filePath: packPath,
    version: metadata.version,
    expectedSha256: metadata.sha256,
    expectedSizeBytes: metadata.sizeBytes,
    signature: metadata.signature,
    publicKey: readPublicKey(publicKeyPath),
  });
  process.stdout.write(`${metadata.version}\n`);
}

main().catch((error) => {
  process.stderr.write(`Проверка пакета не пройдена: ${error.message}\n`);
  process.exit(1);
});
