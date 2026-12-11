/**
 * Поля компании в теме и приветствии письма рассылки: «{ИНН}», «{ФИО руководителя}» …
 * (ТЗ/в-работе/TZ_CONTACT_INN_COLUMN_AND_LETTER_FIELDS.ru.md, п. 4.1, 4.3).
 */
const { FIELD_BY_KEY, MANAGEMENT_COMPANY } = require('./contactRegistryComment');

/** Название поля в шаблоне → ключ значения; ключи реестра становятся полями автоматически */
const LETTER_FIELDS = {
  ...Object.fromEntries(
    Object.entries(FIELD_BY_KEY).filter(([, field]) => field !== 'manager').map(([label, field]) => [label, field])
  ),
  'ФИО руководителя': 'managerName',
  Название: 'name',
  'ссылка на сайт': 'site',
  'телефон приёмной': 'receptionPhone',
  'email приёмной': 'receptionEmail',
};

const FIELD_RE = /\{([^{}]+)\}/g;
const MANAGER_LABEL_RE = /Руководитель:/;

function fieldNames(text) {
  return [...String(text || '').matchAll(FIELD_RE)].map((m) => m[1].trim());
}

function hasLetterFields(...texts) {
  return texts.some((text) => fieldNames(text).length > 0);
}

/** Неизвестные поля шаблона — подготовка черновика должна остановиться с их названиями */
function unknownLetterFields(...texts) {
  const unknown = new Set();
  for (const text of texts) {
    for (const name of fieldNames(text)) if (!(name in LETTER_FIELDS)) unknown.add(name);
  }
  return [...unknown];
}

function valueOf(values, name) {
  const v = values[LETTER_FIELDS[name]];
  return v == null ? '' : String(v).trim();
}

/** Строка с полями: кусок «, подпись {поле}» с пустым полем убирается; все пустые — null */
function renderLine(line, values) {
  const kept = [];
  let filled = 0;
  for (const piece of line.split(/,\s+/)) {
    const names = fieldNames(piece);
    if (!names.length) {
      kept.push(piece);
      continue;
    }
    if (names.some((name) => !valueOf(values, name))) continue;
    kept.push(piece.replace(FIELD_RE, (_, name) => valueOf(values, name.trim())));
    filled += 1;
  }
  if (!filled) return null;
  let out = kept.join(', ');
  if (values.managerPost === MANAGEMENT_COMPANY && fieldNames(line).includes('ФИО руководителя')) {
    out = out.replace(MANAGER_LABEL_RE, `${MANAGEMENT_COMPANY}:`);
  }
  return out;
}

/**
 * Подставить поля в текст. Пустые поля и строки убираются, заголовок «…:» без строк данных — тоже.
 * @throws {Error} неизвестное поле (error.unknownFields)
 */
function renderLetterFields(text, values = {}) {
  const unknown = unknownLetterFields(text);
  if (unknown.length) {
    throw Object.assign(new Error(`Неизвестное поле в шаблоне: ${unknown.map((n) => `{${n}}`).join(', ')}`), {
      status: 400,
      unknownFields: unknown,
    });
  }
  const lines = String(text || '').split('\n');
  const out = [];
  let header = null;
  for (const line of lines) {
    if (!fieldNames(line).length) {
      if (header && header.dataLeft === 0 && header.dataTotal > 0) out.splice(header.index, 1);
      header = /:\s*$/.test(line.trim()) ? { index: out.length, dataTotal: 0, dataLeft: 0 } : null;
      out.push(line);
      continue;
    }
    const rendered = renderLine(line, values);
    if (header) {
      header.dataTotal += 1;
      if (rendered != null) header.dataLeft += 1;
    }
    if (rendered != null) out.push(rendered);
  }
  if (header && header.dataLeft === 0 && header.dataTotal > 0) out.splice(header.index, 1);
  return out.join('\n');
}

module.exports = { LETTER_FIELDS, hasLetterFields, unknownLetterFields, renderLetterFields };
