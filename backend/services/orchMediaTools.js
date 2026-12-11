/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Платные записи ведущего вне карточки: картинка или видео в медиатеку
 * и пакет фото для объявлений (список марок или CSV). Только после «да».
 * Бесплатно: найти в интернете фото-образец техники и положить его к задаче.
 */

const path = require('path');

const ownerGuard = require('./orchOwnerGuard');

const ASPECTS = new Set(['1:1', '9:16', '16:9', '4:3', '3:4']);
const MAX_TARGETS = 20;
const MAX_FOUND = 3;
const MAX_TRIES = 10;
const MIN_REF_BYTES = 30000;
const REF_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const STOCK_FILTER = '-shutterstock -depositphotos -getty -alamy -dreamstime';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function requireOwner(ownerUserId) {
  const owner = ownerGuard.sessionIdOf(ownerUserId);
  if (!owner) throw fail('OWNER_REQUIRED', 'Нет владельца беседы', 403);
  return owner;
}

async function ownedJob(jobId, owner, hooks) {
  if (!jobId) return null;
  const store = hooks.jobStore || require('./orchJobStore');
  const job = await store.getJob(jobId);
  return ownerGuard.isOwnedBy(job, owner) ? job : null;
}

/** Фото-образцы этой задачи (только своей); file — взять один конкретный. */
async function jobReferences(jobId, owner, hooks, file = '') {
  try {
    const job = await ownedJob(jobId, owner, hooks);
    if (!job) return [];
    const wanted = path.basename(String(file || ''));
    const names = job.plan?.reference_files || [];
    if (wanted && !names.includes(wanted)) throw fail('NO_REFERENCE', `Нет образца ${wanted} у задачи`);
    const scoped = wanted ? { ...job, plan: { ...job.plan, reference_files: [wanted] } } : job;
    return await (hooks.jobRefs || require('./orchJobRefs')).loadRefs(scoped);
  } catch (e) {
    if (e.code === 'NO_REFERENCE') throw e;
    return [];
  }
}

function refUrl(jobId, file) {
  return `/api/media-agent/lead/${encodeURIComponent(jobId)}/refs/${encodeURIComponent(file)}`;
}

async function downloadImage(url, hooks) {
  const fetchBuffer = hooks.fetchBuffer || require('../utils/safeHttpFetch').safeFetchBuffer;
  const res = await fetchBuffer(url, {
    timeoutMs: 20000,
    maxBytes: 8 * 1024 * 1024,
    maxRedirects: 3,
    allowedContentTypes: ['image/'],
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
    },
  });
  const mime = String(res.contentType || '').split(';')[0].trim().toLowerCase();
  if (!REF_MIMES.has(mime)) throw new Error(`type ${mime || 'unknown'}`);
  if (!res.body || res.body.length < MIN_REF_BYTES) throw new Error('too small');
  return { mime, base64: res.body.toString('base64') };
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Поиск фото техники в интернете → до 3 образцов в папку задачи (не в медиатеку). */
async function findReference({ ownerUserId, jobId, query, count = MAX_FOUND } = {}, hooks = {}) {
  const owner = requireOwner(ownerUserId);
  const text = String(query || '').trim().slice(0, 200);
  if (!text) throw fail('EMPTY_QUERY', 'Нужен запрос: марка и модель');
  const job = await ownedJob(jobId, owner, hooks);
  if (!job) throw fail('NO_JOB', 'Нет задачи для образцов', 404);
  const want = Math.max(1, Math.min(MAX_FOUND, Number(count) || MAX_FOUND));
  const search = hooks.imageSearch || require('./listingPool/imageSearch');
  let hits = [];
  try {
    ({ hits = [] } = await search.searchInternetImages(`${text} ${STOCK_FILTER}`, { limit: 24 }));
  } catch (e) {
    if (e.code !== 'IMAGE_SEARCH_EMPTY') throw e;
  }
  const images = [];
  const sources = [];
  for (const hit of hits.slice(0, MAX_TRIES)) {
    if (images.length >= want) break;
    try {
      images.push(await downloadImage(hit.url, hooks));
      sources.push(hit.url);
    } catch { /* следующий кандидат */ }
  }
  if (!images.length) {
    return { references: [], reply_hint: 'Подходящих фото не нашёл — попроси пользователя приложить фото.' };
  }
  const existing = job.plan?.reference_files || [];
  const names = await (hooks.jobRefs || require('./orchJobRefs')).saveRefs(job.id, images, existing);
  const added = names.filter((name) => !existing.includes(name));
  if (hooks.attachJob) await hooks.attachJob(job.id, { reference_files: names });
  return {
    references: added.map((file, i) => ({
      file,
      url: refUrl(job.id, file),
      source_url: sources[i] || null,
      source_host: hostOf(sources[i]),
    })),
    reply_hint: 'Образец по умолчанию — первый. Генерацию кадров ведёт отдельный исполнитель image, не lead.',
  };
}

async function generateMedia({
  ownerUserId,
  jobId,
  kind = 'image',
  prompt,
  aspect = '1:1',
  model = '',
  useReference = false,
  referenceFile = '',
  idempotencyKey,
} = {}, hooks = {}) {
  const owner = requireOwner(ownerUserId);
  const text = String(prompt || '').trim();
  if (!text) throw fail('EMPTY_PROMPT', 'Нужно описание картинки или видео');
  const mediaKind = kind === 'video' ? 'video' : 'image';
  const pick = useReference || referenceFile;
  const [reference = null] = pick ? await jobReferences(jobId, owner, hooks, referenceFile) : [];
  const policy = hooks.imagePolicy || require('./mediaImagePolicy');
  if (mediaKind === 'image' && !reference && policy.looksLikeNamedEquipment(text)) {
    throw fail('NEED_REFERENCE', 'Конкретную технику без образца не рисую: сначала image.find_reference или фото от пользователя.');
  }
  const cardMedia = hooks.cardMedia || require('./orchCardMedia');
  const gen = await cardMedia.liveGenerateFrame({
    prompt: text,
    aspect: ASPECTS.has(aspect) ? aspect : '1:1',
    kind: mediaKind,
    model: String(model || '').trim() || undefined,
    slot_id: 'free',
    ownerUserId: owner,
    idempotencyKey,
    reference,
  });
  const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
  const fileName = mediaKind === 'video' ? `ai_video_${stamp}.mp4` : `ai_image_${stamp}.jpg`;
  const media = hooks.media || require('./mediaAgentService');
  const saved = await media.storeGeneratedFrame({
    url: gen.url,
    fileName,
    mimeHint: mediaKind === 'video' ? 'video/mp4' : 'image/jpeg',
    ownerUserId: owner,
    authorAddress: `user:${owner}`,
    idempotencyKey,
  });
  return {
    kind: mediaKind,
    media_id: saved?.id || null,
    url: saved?.url || gen.url,
    file_name: fileName,
    model: gen.model || model || null,
  };
}

function targetsFrom({ documents = [], csvIndex, targets = [] }, hooks) {
  if (csvIndex != null && csvIndex !== '') {
    const doc = documents[Number(csvIndex)];
    if (!doc) throw fail('NO_FILE', 'Нет приложенного файла с таким номером');
    const text = doc.text || (Buffer.isBuffer(doc.buffer) ? doc.buffer.toString('utf8') : '');
    const parsed = (hooks.listingCsv || require('./listingCsv')).parseListingCsv(text);
    return { list: parsed.candidates || [], sourceFile: doc.filename || null };
  }
  const list = (Array.isArray(targets) ? targets : [])
    .map((row) => ({ brand: String(row?.brand || '').trim(), model: String(row?.model || '').trim() }))
    .filter((row) => row.brand && row.model);
  return { list, sourceFile: null };
}

async function startListingBatch({
  ownerUserId,
  jobId,
  documents = [],
  csvIndex,
  targets,
  photos,
  searchCount,
  video = 'skip',
} = {}, hooks = {}) {
  const owner = requireOwner(ownerUserId);
  const keep = Number(photos);
  if (!Number.isInteger(keep) || keep < 1 || keep > 10) {
    throw fail('PHOTOS_REQUIRED', 'Нужно число фото от 1 до 10');
  }
  const { list, sourceFile } = targetsFrom({ documents, csvIndex, targets }, hooks);
  if (!list.length) throw fail('NO_TARGETS', 'Не нашёл марку и модель — нужен список или CSV');
  if (list.length > MAX_TARGETS) throw fail('TOO_MANY_TARGETS', `Не больше ${MAX_TARGETS} объектов за раз`);
  const search = Math.max(keep, Math.min(30, Number(searchCount) || keep));
  const listingBatch = hooks.listingBatch || require('./listingBatchService');
  const batch = await listingBatch.startBatch({
    message: '',
    targets: list.map((row) => ({
      brand: row.brand,
      model: row.model,
      keep_target: keep,
      search_count: search,
      websites: row.websites || [],
    })),
    ownerUserId: owner,
    targetOwnerUserId: owner,
    runMode: 'execute',
    seedImages: await jobReferences(jobId, owner, hooks),
    sourceFile,
    keepTarget: keep,
    videoPolicy: video === 'generate' ? 'generate' : 'skip',
  });
  return {
    batch_id: batch.id,
    status: batch.status,
    targets: list.map((row) => `${row.brand} ${row.model}`),
    photos: keep,
    reply_hint: batch.reply_hint || null,
  };
}

module.exports = {
  findReference,
  generateMedia,
  startListingBatch,
};
