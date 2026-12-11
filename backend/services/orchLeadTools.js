/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Набор инструментов: реестр агента ∩ каталог (с parameters) ∩ права.
 * Флаг catalog.lead больше не режет helpers — allowlist агента главный.
 */

const { loadCatalog } = require('./orchToolCatalog');
const { allowedTools, allAgents, getAgent } = require('./orchAgentRegistry');
const orchInstanceSettings = require('./orchInstanceSettingsService');

const HANDOFF_TOOLS = new Set();
const DELEGATE_TOOL = 'agents.delegate';

/** Список помощников в agents.delegate — из реестра, включая созданных редактором. */
function withDelegates(tool) {
  if (tool.id !== DELEGATE_TOOL) return tool;
  const helpers = allAgents().filter((agent) => agent.delegate === true && agent.enabled !== false);
  const custom = helpers.filter((agent) => agent.custom);
  const params = structuredClone(tool.parameters);
  params.properties.tasks.items.properties.agent_id.enum = helpers.map((agent) => agent.id);
  const lines = helpers.map((agent) => {
    const write = agent.delegate_writes ? ' (может писать)' : ' (только чтение)';
    return `${agent.id} — ${agent.title}${write}: ${agent.description}`;
  });
  const extra = custom.map((agent) => `${agent.id} — ${agent.title}: ${agent.description}`).join(' ');
  const catalog = lines.join(' ');
  return {
    ...tool,
    description: [
      'Поручить работу помощникам (до 3 сразу). Ведущий сам CRM/таблицы/медиа/черновики карточек не трогает.',
      catalog,
      extra ? `Помощники редактора: ${extra}` : '',
    ].filter(Boolean).join(' '),
    parameters: params,
  };
}

function delegateWritesInArgs(args = {}) {
  const tasks = Array.isArray(args.tasks) ? args.tasks : [];
  return tasks.some((task) => getAgent(task?.agent_id)?.delegate_writes === true);
}

function functionName(toolId) {
  return String(toolId).replace(/\./g, '__');
}

function needsApproval(tool, args = null) {
  if (tool?.side_effects === true) return true;
  if (tool?.id === DELEGATE_TOOL && args && delegateWritesInArgs(args)) return true;
  return false;
}

function isHandoff(tool) {
  return HANDOFF_TOOLS.has(tool?.id);
}

/**
 * @param {{ agentId?: string, can?: (permission: string) => Promise<boolean> }} opts
 * `can` проверяет поле `permission` инструмента (ключ PERMISSIONS); без поля — достаточно доступа к оркестратору.
 * `readOnly` — без пишущих инструментов (помощник без delegate_writes).
 */
async function leadToolset({ agentId = 'orchestrator', can = null, readOnly = false } = {}) {
  await require('./orchCustomAgents').ensureLoaded();
  const allowed = new Set(allowedTools(agentId));
  const disabled = new Set(await orchInstanceSettings.getDisabledTools());
  const candidates = (loadCatalog().tools || [])
    .filter((tool) => tool.parameters && allowed.has(tool.id))
    .filter((tool) => !disabled.has(tool.id))
    .filter((tool) => !readOnly || (!needsApproval(tool) && !isHandoff(tool)))
    .map(withDelegates);
  const tools = [];
  for (const tool of candidates) {
    if (tool.permission && !(can && await can(tool.permission))) continue;
    tools.push(tool);
  }
  const byName = new Map(tools.map((tool) => [functionName(tool.id), tool]));
  return {
    tools,
    byName,
    definitions: tools.map((tool) => ({
      type: 'function',
      function: {
        name: functionName(tool.id),
        description: needsApproval(tool)
          ? `${tool.description} Выполняется только после подтверждения пользователя.`
          : tool.description,
        parameters: tool.parameters,
      },
    })),
  };
}

module.exports = {
  leadToolset,
  functionName,
  needsApproval,
  isHandoff,
  delegateWritesInArgs,
  DELEGATE_TOOL,
};
