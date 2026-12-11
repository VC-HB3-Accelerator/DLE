/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Бюджет задачи ведущего и сжатие истории модели.
 * Сжатие сохраняет пары «вызов инструмента → ответ», иначе модель отвергнет историю.
 */

const LIMITS = Object.freeze({
  ms: 10 * 60 * 1000,
  model_calls: 40,
  tool_calls: 80,
});
const KEEP_FULL_RESULTS = 6;
const CONTEXT_CHARS = 120000;
const KEEP_TAIL_GROUPS = 2;

function emptyBudget() {
  return { active_ms: 0, model_calls: 0, tool_calls: 0 };
}

/** Причина остановки по бюджету или null. activeMs — время текущего отрезка работы. */
function overBudget(budget = {}, activeMs = 0, limits = LIMITS) {
  if ((budget.model_calls || 0) >= limits.model_calls) return 'model_calls';
  if ((budget.tool_calls || 0) >= limits.tool_calls) return 'tool_calls';
  if ((budget.active_ms || 0) + activeMs >= limits.ms) return 'time';
  return null;
}

const BUDGET_TEXT = {
  model_calls: `${LIMITS.model_calls} обращений к модели`,
  tool_calls: `${LIMITS.tool_calls} вызовов инструментов`,
  time: `${Math.round(LIMITS.ms / 60000)} минут работы`,
};

function budgetReason(reason) {
  return BUDGET_TEXT[reason] || 'лимит задачи';
}

function sizeOf(messages) {
  return messages.reduce((sum, m) => sum + String(m.content || '').length
    + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0);
}

const COMPACT_MARK = '[сжато] ';

/** Старые ответы инструментов — до строки итога; последние KEEP_FULL_RESULTS остаются целиком. */
function shrinkOldResults(messages, summaries = {}) {
  const toolIdx = [];
  messages.forEach((m, i) => { if (m.role === 'tool') toolIdx.push(i); });
  const old = toolIdx.slice(0, Math.max(0, toolIdx.length - KEEP_FULL_RESULTS));
  let changed = 0;
  for (const i of old) {
    const m = messages[i];
    if (String(m.content || '').startsWith(COMPACT_MARK)) continue;
    messages[i] = { ...m, content: `${COMPACT_MARK}${summaries[m.tool_call_id] || 'результат получен'}` };
    changed += 1;
  }
  return changed;
}

function groupsOf(messages) {
  const groups = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
    let end = i + 1;
    while (end < messages.length && messages[end].role === 'tool') end += 1;
    groups.push({ start: i, end });
    i = end - 1;
  }
  return groups;
}

function foldGroup(messages, { start, end }, summaries) {
  const call = messages[start];
  const lines = call.tool_calls.map((tc) => {
    const args = String(tc.function?.arguments || '').slice(0, 150);
    return `- ${tc.function?.name || 'tool'}(${args}) → ${summaries[tc.id] || 'выполнено'}`;
  });
  const text = [call.content, `${COMPACT_MARK}Ранее вызвано:`, ...lines].filter(Boolean).join('\n');
  messages.splice(start, end - start, { role: 'assistant', content: text });
}

/**
 * Сжимает историю на месте, если она больше CONTEXT_CHARS.
 * Возвращает число изменённых сообщений.
 */
function compact(messages, summaries = {}, { maxChars = CONTEXT_CHARS } = {}) {
  if (sizeOf(messages) <= maxChars) return 0;
  let changed = shrinkOldResults(messages, summaries);
  for (;;) {
    if (sizeOf(messages) <= maxChars) break;
    const groups = groupsOf(messages);
    if (groups.length <= KEEP_TAIL_GROUPS) break;
    foldGroup(messages, groups[0], summaries);
    changed += 1;
  }
  return changed;
}

module.exports = {
  LIMITS,
  CONTEXT_CHARS,
  emptyBudget,
  overBudget,
  budgetReason,
  compact,
  sizeOf,
};
