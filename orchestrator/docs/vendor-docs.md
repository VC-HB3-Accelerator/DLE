# Документация вендоров (OpenAI / Anthropic / Google / Qwen)

Читать паттерны — да. Тянуть их SDK в прод B2-B4 **не обязательно**: у нас Node + Qwen Cloud + свой runtime.

## Anthropic (самое полезное для дизайна)

Источники:
- [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- [Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Multi-agent research (orchestrator–workers)

**Взять:**
1. Начинать с простого: один LLM + tools; multi-agent только когда eval показал нужду.  
2. Workflow vs agent: фиксированный пайплайн (наш listing 8+1) ≠ свободный agent loop.  
3. **ACI**: описания tools как для нового сотрудника — однозначные имена параметров (`user_id` не `user`).  
4. Мало tools, namespace (`media.ingest_to_album`, не 80 штук в одном промпте).  
5. Резать огромные ответы tools (pagination / truncate).  
6. Прозрачный план шагов (наш UI plan + `run_mode`).  
7. Framework — ок для прототипа; в проде понимать свой loop.

Уже отражено: Brief/Artifact, catalog tools, plan UI, leaf-only spawn.

## OpenAI

Источники:
- [Practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-ai-agents.pdf) / business guides
- [Agents SDK](https://openai.github.io/openai-agents-python/agents/) — Agents, Handoffs, Guardrails, Approvals

**Взять:**
1. **Manager + agents-as-tools** (оркестратор держит контроль) vs **handoffs** (peer забирает диалог). Нам нужен **manager**, не handoff чата editor’у к image-агенту.  
2. **Guardrails** input/output + **approvals** на опасные side effects (= human gate, `run_mode=plan`).  
3. Tracing/audit шагов job.  
4. Trusted runtime отдельно от sandbox compute (секреты/ACL не в «песочнице воркера»).

Не обязательно: ставить OpenAI Agents SDK — у нас Qwen Cloud.

## Google (Gemini / ADK)

Источники:
- [ADK multi-agents](https://google.github.io/adk-docs/agents/multi-agents/)
- [Workflow patterns](https://adk.dev/workflows/patterns/)

**Взять:**
1. Явные workflow: Sequential / Parallel / Loop — для пакета listing: sequential + parallel по независимым targets.  
2. Coordinator + specialist с чётким `description` (наш registry).  
3. Режимы субагента вроде task / single_turn (воркер сделал — вернул контроль lead’у) ≈ наш leaf Artifact.  
4. Shared state с разными ключами при parallel (избегать гонок) ≈ разные `task_id` / album slots.

Не обязательно: Google ADK в Docker.

## Qwen / DashScope (наш провайдер)

Источники:
- [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent) — Assistant, ReActChat, Router, GroupChat, tools/MCP  
- DashScope: chat, VL, Wan image/video (уже в `mediaAgentService`)

**Взять:**
1. **Router** к vision vs tool-агенту — идея для critic(VL) vs research(chat).  
2. ReAct loop для research/tools.  
3. Чёткие `description` + `parameters` у tools (как у BaseTool).  
4. GroupChat critic↔advocate — **не** для listing v1 (шум); critic остаётся отдельным step, не дебаты.

В проде: API DashScope / compatible-mode, не обязателен пакет `qwen-agent` на Python.

## Сводка: что ещё усилить у нас

| Идея вендора | Куда в B2-B4 |
|---|---|
| Guardrails + approvals | `run_mode` + tool ACL + acceptor |
| Manager ≠ handoff | spawn leaf, контроль у orchestrator |
| Sequential + Parallel workflow | plan steps; parallel только независимые models |
| Truncate tool output | fetcher/search: лимит кандидатов в brief.budget |
| Eval простых agent-loops | checklist + кейс Voyah fail |
| Tracing | job.steps[] + Debug UI |

## Не тащить слепо

- Их SDK как единственный runtime.  
- GroupChat/swarm «для красоты».  
- Доверие к модели вместо code ACL.  
- Чужие hosted Agents Cloud вместо нашего `owner_user_id`.
