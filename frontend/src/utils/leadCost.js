/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Цена хода ведущего: расход токенов по моделям × цены редактора за 1 млн токенов.
 */

/** @returns {{ amounts: Record<string, number>, unpriced: string[] }} */
export function turnCost(usage, prices = []) {
  const amounts = {};
  const unpriced = [];
  const byKey = new Map(prices.map((row) => [`${row.provider}:${row.model}`, row]));
  for (const [key, row] of Object.entries(usage?.by_model || {})) {
    const price = byKey.get(key);
    if (!price) {
      unpriced.push(key.slice(key.indexOf(':') + 1));
      continue;
    }
    const cached = Math.min(Number(row.cached) || 0, Number(row.input) || 0);
    const fresh = (Number(row.input) || 0) - cached;
    const cachedPrice = price.cached_per_m == null ? price.input_per_m : price.cached_per_m;
    const sum = (fresh * price.input_per_m + cached * cachedPrice + (Number(row.output) || 0) * price.output_per_m) / 1e6;
    amounts[price.currency] = (amounts[price.currency] || 0) + sum;
  }
  return { amounts, unpriced };
}

export function formatTokens(n, locale = 'ru') {
  const value = Number(n) || 0;
  if (value < 1000) return String(value);
  return `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })}k`;
}

export function formatMoney(amount, currency, locale = 'ru') {
  const digits = amount > 0 && amount < 1 ? 3 : 2;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: digits }).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${currency}`;
  }
}
