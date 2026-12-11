/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Цены текстовых моделей ведущего за 1 млн токенов. Заполняет редактор; окно считает по ним цену хода.
 */

const CURRENCIES = ['RUB', 'USD', 'CNY'];
const MAX_ROWS = 100;

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function fail(message) {
  const error = new Error(message);
  error.code = 'PRICE_INVALID';
  error.status = 400;
  error.expose = true;
  return error;
}

function price(value, label, { optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === '')) return null;
  const n = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw fail(`${label}: нужна цена от 0`);
  return Math.round(n * 10000) / 10000;
}

function toPublic(row) {
  return {
    provider: row.provider,
    model: row.model,
    input_per_m: Number(row.input_per_m),
    output_per_m: Number(row.output_per_m),
    cached_per_m: row.cached_per_m == null ? null : Number(row.cached_per_m),
    currency: row.currency,
  };
}

async function list(hooks = {}) {
  const { rows } = await query(hooks)(
    `SELECT provider, model, input_per_m, output_per_m, cached_per_m, currency
     FROM ai_model_prices ORDER BY provider, model`
  );
  return rows.map(toPublic);
}

/** Сохранить цены: строка без входа и выхода (обе пустые) — удаляет цену модели. */
async function save(rows, userId, hooks = {}) {
  const items = Array.isArray(rows) ? rows.slice(0, MAX_ROWS) : [];
  const clean = items.map((row, i) => {
    const provider = String(row?.provider || '').trim().slice(0, 40);
    const model = String(row?.model || '').trim().slice(0, 160);
    if (!provider || !model) throw fail(`Строка ${i + 1}: нужны провайдер и модель`);
    const empty = [row.input_per_m, row.output_per_m].every((v) => v === null || v === undefined || v === '');
    if (empty) return { provider, model, remove: true };
    const currency = String(row.currency || 'RUB').toUpperCase();
    if (!CURRENCIES.includes(currency)) throw fail(`Строка ${i + 1}: валюта — ${CURRENCIES.join(', ')}`);
    return {
      provider,
      model,
      input: price(row.input_per_m, `${model}, вход`),
      output: price(row.output_per_m, `${model}, выход`),
      cached: price(row.cached_per_m, `${model}, кэш`, { optional: true }),
      currency,
    };
  });
  for (const row of clean) {
    if (row.remove) {
      await query(hooks)('DELETE FROM ai_model_prices WHERE provider = $1 AND model = $2', [row.provider, row.model]);
      continue;
    }
    await query(hooks)(
      `INSERT INTO ai_model_prices (provider, model, input_per_m, output_per_m, cached_per_m, currency, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (provider, model) DO UPDATE SET
         input_per_m = EXCLUDED.input_per_m, output_per_m = EXCLUDED.output_per_m,
         cached_per_m = EXCLUDED.cached_per_m, currency = EXCLUDED.currency,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [row.provider, row.model, row.input, row.output, row.cached, row.currency, Number(userId) || null]
    );
  }
  return list(hooks);
}

module.exports = {
  CURRENCIES,
  list,
  save,
};
