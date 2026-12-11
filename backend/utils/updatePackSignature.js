const crypto = require('crypto');
const fs = require('fs');

const SIGNATURE_FORMAT = 'dle-update-pack-v1';

function normalizeSha256(value) {
  const sha256 = String(value || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Некорректный SHA-256 пакета обновления');
  }
  return sha256;
}

function normalizeSize(value) {
  const size = Number(value);
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error('Некорректный размер пакета обновления');
  }
  return size;
}

function normalizeVersion(value) {
  const version = String(value || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(version)) {
    throw new Error('Некорректная версия пакета обновления');
  }
  return version;
}

function createSignedMessage({ version, sha256, sizeBytes }) {
  return Buffer.from([
    SIGNATURE_FORMAT,
    normalizeVersion(version),
    normalizeSha256(sha256),
    String(normalizeSize(sizeBytes)),
    '',
  ].join('\n'), 'utf8');
}

function signMetadata(metadata, privateKey) {
  return crypto.sign(null, createSignedMessage(metadata), privateKey).toString('base64');
}

function verifyMetadata(metadata, signature, publicKey) {
  const encoded = String(signature || '').trim();
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('Подпись пакета обновления отсутствует или повреждена');
  }
  let signatureBuffer;
  try {
    signatureBuffer = Buffer.from(encoded, 'base64');
  } catch {
    throw new Error('Подпись пакета обновления имеет неверный формат');
  }
  if (signatureBuffer.length !== 64) {
    throw new Error('Подпись пакета обновления имеет неверную длину');
  }
  if (!crypto.verify(null, createSignedMessage(metadata), publicKey, signatureBuffer)) {
    throw new Error('Подпись пакета обновления не прошла проверку');
  }
  return true;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function inspectPack(filePath) {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) {
    throw new Error('Пакет обновления не является обычным файлом');
  }
  return {
    sha256: await sha256File(filePath),
    sizeBytes: stat.size,
  };
}

function readPublicKey(filePath) {
  const pem = fs.readFileSync(filePath, 'utf8');
  const key = crypto.createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Ключ проверки обновлений должен быть Ed25519');
  }
  return key;
}

function readPrivateKey(filePath) {
  const pem = fs.readFileSync(filePath, 'utf8');
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Ключ подписи обновлений должен быть Ed25519');
  }
  return key;
}

async function verifyPackFile({
  filePath,
  version,
  expectedSha256,
  expectedSizeBytes,
  signature,
  publicKey,
}) {
  const actual = await inspectPack(filePath);
  const sha256 = normalizeSha256(expectedSha256);
  const sizeBytes = normalizeSize(expectedSizeBytes);
  if (actual.sha256 !== sha256) {
    throw new Error('SHA-256 скачанного пакета не совпадает с подписанным значением');
  }
  if (actual.sizeBytes !== sizeBytes) {
    throw new Error('Размер скачанного пакета не совпадает с подписанным значением');
  }
  verifyMetadata({ version, sha256, sizeBytes }, signature, publicKey);
  return actual;
}

module.exports = {
  SIGNATURE_FORMAT,
  createSignedMessage,
  signMetadata,
  verifyMetadata,
  sha256File,
  inspectPack,
  readPublicKey,
  readPrivateKey,
  verifyPackFile,
};
