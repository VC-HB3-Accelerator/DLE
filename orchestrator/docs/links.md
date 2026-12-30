# Документы и решения

| Документ | Роль |
|---|---|
| `../../ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md` | runtime, реестр, tools, фазы |
| `../../ТЗ/в-работе/TZ_MEDIA_AGENT_BATCH.ru.md` | продукт 8+1, website+web, папки профиля |
| `../../ТЗ/в-работе/TZ_MEDIA_AGENT.ru.md` | UI Studio |
| `../../ТЗ/выполненные/TZ_PROFILE_MEDIA.ru.md` | ACL медиаресурсов |
| `data/crm-import-oborudovanie-5mln-2026.csv` | вход для тестов |
| `data/listing-pilot/` | урок качества (voyah-free) |

## Решения lab

- Skills: один каталог ОС → в проде `agent-skills/` (миграция с `media-agent-skills/`).
- Эта папка `orchestrator/` — **local lab**, не замена `backend/services` до явного выката.
- Cursor IDE (выбор оркестратора): Skill `.cursor/skills/orchestrator-lab/` + Rule `.cursor/rules/orchestrator-lab.mdc`.
- **Не** Marketplace Plugins / чужие Subagents вместо `agents/registry.json`.
- Оставляем: Context7 MCP, Task/explore по коду, project rules (consent).
- Паттерны OpenClaw/Hermes — см. `oss-notes.md` и TZ §4.5 / §4a (без зависимости).
- Паттерны OpenAI/Anthropic/Google/Qwen — см. `vendor-docs.md` и TZ §4b.
