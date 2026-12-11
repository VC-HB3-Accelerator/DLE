/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Повтор той же заявки после ошибки не выполняется снова.
 * Второй раз модель не спрашивается: выбор у редактора, задача остаётся открытой.
 */

'use strict';

const crypto = require('crypto');

const MAX_FAILED = 40;
const ERROR_CHARS = 400;

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function signature(toolId, args) {
  return crypto.createHash('sha256').update(`${toolId}\n${stable(args || {})}`).digest('hex');
}

function listOf(job) {
  return Array.isArray(job?.lead?.failed_calls) ? job.lead.failed_calls : [];
}

function remember(job, toolId, args, result) {
  if (!job?.lead || !result || result.blocked || !result.error) return;
  const key = signature(toolId, args);
  const list = listOf(job);
  if (list.some((row) => row.key === key)) return;
  job.lead.failed_calls = [...list, {
    key,
    tool: String(toolId || ''),
    error: String(result.error).slice(0, ERROR_CHARS),
  }].slice(-MAX_FAILED);
}

function prior(job, toolId, args) {
  const key = signature(toolId, args);
  return listOf(job).find((row) => row.key === key) || null;
}

function editorQuestion({ toolId, prior, failed } = {}) {
  const lines = (Array.isArray(failed) ? failed : []).slice(-8).map((row) => `${row.tool}: ${row.error}`);
  return {
    kind: 'repeat_stuck',
    text: [
      `Шаг «${toolId || 'инструмент'}» с этими аргументами снова не выполняю.`,
      prior?.error ? `Ошибка: ${prior.error}` : '',
      lines.length ? `Уже пробовали:\n${lines.join('\n')}` : '',
      'Напишите новое условие. Или выберите: пропустить шаг, остановить задачу. Пока выбора нет, задача открыта.',
    ].filter(Boolean).join('\n\n'),
    options: [
      { id: 'skip', label: 'Пропустить этот шаг' },
      { id: 'stop', label: 'Остановить задачу' },
    ],
    allow_multiple: false,
    previous_error: prior?.error || '',
  };
}

module.exports = {
  signature,
  remember,
  prior,
  editorQuestion,
};
