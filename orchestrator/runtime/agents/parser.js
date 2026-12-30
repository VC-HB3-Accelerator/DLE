'use strict';

const { chatWith, parseJsonLoose } = require('../llm');
const { splitWebsites } = require('../csv');

async function parseTargetsFromRow(row, { chatProvider, focusModels }) {
  const websites = splitWebsites(row.website || row.Website || '');
  const name = row.name || row.Name || '';
  const comment = row.comment || row.Comment || '';

  const sys = `Ты parser-агент. Из строки CRM извлеки список техники (brand+model) для объявлений.
Верни ТОЛЬКО JSON:
{"targets":[{"brand":"","model":"","websites":[],"hints":[]}],"notes":""}
Правила: только конкретные модели/линейки с названиями; не включай чистых дилеров без своей модели если в комментарии только "дилер X"; websites из строки; hints из тегов. Максимум 8 targets на строку.`;

  const user = `Бренд/компания: ${name}\nСайты: ${websites.join('; ')}\nКомментарий:\n${comment}\n${
    focusModels?.length ? `Фокус только на моделях: ${focusModels.join(', ')}` : ''
  }`;

  const { content, model } = await chatWith(chatProvider, [
    { role: 'system', content: sys },
    { role: 'user', content: user },
  ], { json: true, maxTokens: 2500 });

  const parsed = parseJsonLoose(content) || { targets: [] };
  const targets = (parsed.targets || [])
    .map((t) => ({
      brand: String(t.brand || name).trim(),
      model: String(t.model || '').trim(),
      websites: Array.isArray(t.websites) && t.websites.length ? t.websites : websites,
      hints: Array.isArray(t.hints) ? t.hints.map(String) : [],
    }))
    .filter((t) => t.model);

  return { targets, notes: parsed.notes || '', modelUsed: model };
}

module.exports = { parseTargetsFromRow };
