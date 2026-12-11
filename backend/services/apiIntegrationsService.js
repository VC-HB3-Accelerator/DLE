/**
 * API интеграции (/settings/security/integrations/api): формы ключей внешних сервисов.
 * Редактор создаёт форму сам или из шаблона (PRESETS). Значения шифруются одним JSON (encrypt_text);
 * наружу секреты уходят только маской, пустое значение при сохранении — «не менять».
 * Сервисы читают значения по коду: getValues('<код интеграции>').
 */
const db = require('../db');
const logger = require('../utils/logger');
const { getEncryptionKey } = require('../utils/encryptionUtils');

const FIELD_TYPES = ['secret', 'text', 'url'];
const MAX_FIELDS = 20;
const MAX_VALUE = 4000;
const CACHE_MS = 60 * 1000;

const PRESETS = {};

const httpError = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));

let valuesCache = new Map();

function normalizeFields(raw) {
  if (!Array.isArray(raw) || !raw.length) throw httpError(400, 'Добавьте хотя бы одно поле');
  if (raw.length > MAX_FIELDS) throw httpError(400, `Не больше ${MAX_FIELDS} полей`);
  const seen = new Set();
  return raw.map((f) => {
    const key = str(f?.key, 40);
    if (!/^[a-z][a-z0-9_]*$/.test(key)) throw httpError(400, `Ключ поля «${key}»: латиница, цифры и _, начиная с буквы`);
    if (seen.has(key)) throw httpError(400, `Поле «${key}» повторяется`);
    seen.add(key);
    const label = str(f.label, 120);
    if (!label) throw httpError(400, `У поля «${key}» нет подписи`);
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'secret';
    return { key, label, type, required: Boolean(f.required) };
  });
}

function mask(value) {
  const s = String(value || '');
  if (!s) return '';
  return s.length > 12 ? `••••${s.slice(-6)}` : '••••';
}

function publicView(row, values) {
  const fields = row.fields || [];
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    enabled: row.enabled,
    preset: Boolean(PRESETS[row.code]),
    testable: Boolean(PRESETS[row.code]?.test),
    updatedAt: row.updated_at,
    fields: fields.map((f) => {
      const v = values[f.key];
      return { ...f, filled: Boolean(v), value: f.type === 'secret' ? mask(v) : v || '' };
    }),
  };
}

async function readRows(where = '', params = []) {
  const key = getEncryptionKey();
  const q = db.getQuery();
  const rows = (await q(
    `SELECT id, code, decrypt_text(name_encrypted, $1) AS name, decrypt_text(description_encrypted, $1) AS description,
            fields, decrypt_text(values_encrypted, $1) AS values_json, enabled, updated_at
     FROM api_integrations ${where} ORDER BY id`,
    [key, ...params]
  )).rows;
  return rows.map((r) => {
    let values = {};
    try {
      values = r.values_json ? JSON.parse(r.values_json) : {};
    } catch {
      logger.warn(`[apiIntegrations] не читаются значения интеграции ${r.code}`);
    }
    return { row: r, values };
  });
}

async function readOne(id) {
  const [one] = await readRows('WHERE id = $2', [Number(id)]);
  if (!one) throw httpError(404, 'Интеграция не найдена');
  return one;
}

/** Значения полей: пустое — оставить прежнее; поля не из формы отбрасываются. */
function mergeValues(fields, incoming, previous = {}) {
  const out = {};
  for (const f of fields) {
    const v = str(incoming?.[f.key], MAX_VALUE);
    if (v) {
      if (f.type === 'url' && !/^https?:\/\/[^\s]+$/i.test(v)) throw httpError(400, `«${f.label}»: нужен адрес вида https://…`);
      out[f.key] = v;
    } else if (previous[f.key]) {
      out[f.key] = previous[f.key];
    }
  }
  return out;
}

async function list() {
  const items = (await readRows()).map(({ row, values }) => publicView(row, values));
  const used = new Set(items.map((i) => i.code));
  const templates = Object.entries(PRESETS)
    .filter(([code]) => !used.has(code))
    .map(([code, p]) => ({ code, name: p.name, description: p.description, fields: p.fields }));
  return { items, templates };
}

async function create(body, userId) {
  const code = str(body?.code, 64).toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(code)) throw httpError(400, 'Код: латиница, цифры и _, от 2 символов, начиная с буквы');
  const preset = PRESETS[code];
  const name = str(body?.name, 200) || preset?.name;
  if (!name) throw httpError(400, 'Укажите название');
  const fields = normalizeFields(preset ? preset.fields : body?.fields);
  const values = mergeValues(fields, body?.values);
  const key = getEncryptionKey();
  const q = db.getQuery();
  const exists = (await q('SELECT 1 FROM api_integrations WHERE code = $1', [code])).rows.length;
  if (exists) throw httpError(409, `Интеграция с кодом «${code}» уже есть`);
  const id = (await q(
    `INSERT INTO api_integrations (code, name_encrypted, description_encrypted, fields, values_encrypted, enabled, updated_by)
     VALUES ($1, encrypt_text($2, $7), encrypt_text($3, $7), $4, encrypt_text($5, $7), $6, $8) RETURNING id`,
    [code, name, str(body?.description, 1000) || preset?.description || '', JSON.stringify(fields), JSON.stringify(values),
      body?.enabled !== false, key, userId || null]
  )).rows[0].id;
  valuesCache = new Map();
  const one = await readOne(id);
  return publicView(one.row, one.values);
}

async function update(id, body, userId) {
  const { row, values: previous } = await readOne(id);
  const preset = PRESETS[row.code];
  const fields = preset ? normalizeFields(preset.fields) : body?.fields ? normalizeFields(body.fields) : row.fields;
  const values = mergeValues(fields, body?.values, previous);
  for (const k of Array.isArray(body?.clear) ? body.clear : []) delete values[k];
  const name = str(body?.name, 200) || row.name;
  const description = body?.description === undefined ? row.description || '' : str(body.description, 1000);
  const enabled = body?.enabled === undefined ? row.enabled : Boolean(body.enabled);
  const key = getEncryptionKey();
  await db.getQuery()(
    `UPDATE api_integrations SET name_encrypted = encrypt_text($2, $7), description_encrypted = encrypt_text($3, $7),
       fields = $4, values_encrypted = encrypt_text($5, $7), enabled = $6, updated_by = $8, updated_at = NOW()
     WHERE id = $1`,
    [row.id, name, description, JSON.stringify(fields), JSON.stringify(values), enabled, key, userId || null]
  );
  valuesCache = new Map();
  const one = await readOne(row.id);
  return publicView(one.row, one.values);
}

async function remove(id) {
  const { row } = await readOne(id);
  await db.getQuery()('DELETE FROM api_integrations WHERE id = $1', [row.id]);
  valuesCache = new Map();
  return { success: true };
}

async function test(id) {
  const { row, values } = await readOne(id);
  const preset = PRESETS[row.code];
  if (!preset?.test) throw httpError(400, 'Для этой интеграции нет автоматической проверки');
  const missing = preset.fields.filter((f) => f.required && !values[f.key]);
  if (missing.length) throw httpError(400, `Не заполнено: ${missing.map((f) => f.label).join(', ')}`);
  try {
    return { ok: true, message: await preset.test(values) };
  } catch (e) {
    const status = e.response?.status;
    const reason = status === 401 || status === 403 ? 'ключ или логин не приняты' : status ? `ответ ${status}` : e.code || e.message;
    return { ok: false, message: `Проверка не прошла: ${reason}` };
  }
}

/** Значения включённой интеграции по коду (для сервисов); null — нет или выключена. */
async function getValues(code) {
  const hit = valuesCache.get(code);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.values;
  let values = null;
  try {
    const [one] = await readRows('WHERE code = $2 AND enabled = TRUE', [code]);
    values = one ? one.values : null;
  } catch (e) {
    logger.warn(`[apiIntegrations] ${code}: ${e.message}`);
  }
  valuesCache.set(code, { at: Date.now(), values });
  return values;
}

module.exports = { list, create, update, remove, test, getValues, PRESETS };
