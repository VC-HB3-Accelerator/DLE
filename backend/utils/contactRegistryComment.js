/**
 * Разбор реестровых пар «Ключ: значение.» из комментария контакта
 * (ТЗ/в-работе/TZ_CONTACT_INN_COLUMN_AND_LETTER_FIELDS.ru.md, п. 2.2–2.3).
 */
const { isValidInn } = require('../services/companyLookupService');

const FIELD_BY_KEY = {
  ИНН: 'inn',
  КПП: 'kpp',
  ОГРН: 'ogrn',
  Деятельность: 'activity',
  Сотрудники: 'employees',
  Выручка: 'revenue',
  Руководитель: 'manager',
  Адрес: 'address',
};
// Не ключ реестра: приписка импорта, обрывает значение и не разбирается
const STOP_KEYS = ['Общие контакты'];
const KEY_RE = new RegExp(`(?:^|\\.\\s+)(${[...Object.keys(FIELD_BY_KEY), ...STOP_KEYS].join('|')}):\\s*`, 'g');
const MANAGEMENT_COMPANY = 'Управляющая компания';
const INITIAL_END_RE = /(?:^|[\s.,])[А-ЯЁA-Z]\.$/;

function cleanValue(raw) {
  let v = String(raw || '').trim();
  if (v.endsWith('.') && !INITIAL_END_RE.test(v)) v = v.slice(0, -1).trim();
  return v || null;
}

function lineValues(line) {
  const found = [...line.matchAll(KEY_RE)];
  return found.map((m, i) => ({
    key: m[1],
    value: cleanValue(line.slice(m.index + m[0].length, found[i + 1] ? found[i + 1].index : line.length)),
  }));
}

function uniqueNames(value) {
  const seen = new Set();
  return value.split(/\s*,\s*/).filter((part) => {
    const k = part.toLowerCase();
    if (!part || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(', ');
}

function parseManager(value) {
  if (!value) return { managerName: null, managerPost: null };
  const prefix = `${MANAGEMENT_COMPANY}:`;
  if (value.startsWith(prefix)) {
    return { managerName: uniqueNames(value.slice(prefix.length).trim()) || null, managerPost: MANAGEMENT_COMPANY };
  }
  return { managerName: uniqueNames(value) || null, managerPost: null };
}

function toInt(value, re) {
  const m = re.exec(String(value || '').replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, ''));
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * @returns {null | { inn, innValid, kpp, ogrn, activity, employees, revenue, managerName, managerPost, address }}
 *   null — в комментарии нет ключа «ИНН».
 */
function parseRegistryComment(text) {
  const raw = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    for (const { key, value } of lineValues(line)) {
      const field = FIELD_BY_KEY[key];
      if (field && !(field in raw)) raw[field] = value;
    }
  }
  if (!('inn' in raw)) return null;

  const inn = String(raw.inn || '').replace(/\D/g, '');
  return {
    inn,
    innValid: isValidInn(inn),
    kpp: raw.kpp ? raw.kpp.replace(/\D/g, '') || null : null,
    ogrn: raw.ogrn ? raw.ogrn.replace(/\D/g, '') || null : null,
    activity: raw.activity || null,
    employees: toInt(raw.employees, /^(\d[\d ]*)$/),
    revenue: toInt(raw.revenue, /^(-?\d[\d ]*)\s*(?:руб\.?)?$/),
    ...parseManager(raw.manager),
    address: raw.address || null,
  };
}

module.exports = { parseRegistryComment, FIELD_BY_KEY, MANAGEMENT_COMPANY };
