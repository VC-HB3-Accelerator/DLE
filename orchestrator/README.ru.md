# Локальная лаборатория оркестратора

**Статус:** local-only (не прод)  
**ТЗ:** `../ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md`, `../ТЗ/в-работе/TZ_ORCHESTRATOR_CARDS.ru.md`, `../ТЗ/в-работе/TZ_MEDIA_AGENT_BATCH.ru.md`, `../ТЗ/в-работе/TZ_MEDIA_AGENT.ru.md` (индекс: `../ТЗ/README.md`)  
**ТЗ карточек:** `../ТЗ/в-работе/TZ_ORCHESTRATOR_CARDS.ru.md`  
**История срезов (архив):** `docs/архив/`

Здесь Cursor (и позже runtime ОС) ведёт работу **как оркестратор**: реестр агентов, skills, tools, briefs/jobs, чеклисты тестов.  
После успешных локальных прогонов содержимое переносится в прод-пути:

| Здесь (local) | В прод |
|---|---|
| `orchestrator/skills/` | `backend/data/agent-skills/` |
| `orchestrator/agents/` | seed / таблица `ai_agents` |
| `orchestrator/tools/catalog.json` | wrappers в `aiOrchestrator` |
| `orchestrator/jobs/` | таблица `ai_orchestrator_jobs` |
| `orchestrator/workspace/` | temp / не в git (см. `.gitignore`) |

## Дерево

```text
orchestrator/
  agents/          — кто: system prompts + registry.json
  skills/          — как: SKILL.md (единый каталог ОС, черновики)
  tools/           — что вызвать в ОС: catalog.json
  schemas/         — Brief / Artifact / Critic / Job
  jobs/            — шаблоны и примеры задач
  workspace/       — активные прогоны (артефакты, не коммитить мусор)
  tests/           — чеклисты приёмки перед продом
  docs/            — ссылки и решения
```

## Правило ролей

1. **Orchestrator** — только план, `spawn`, `ask_user`, приёмка плана.  
2. **Workers** — узкий brief → artifact.  
3. **Critic ≠ Image** — разные агенты.  
4. Запись на диск профиля / рассылка — только через **tools**, не «на глаз».

## Политики запуска (`run_mode`)

Не путать с режимами чата Cursor (Agent/Plan/Ask).

| `run_mode` | Смысл |
|---|---|
| `ask` | Разбор + вопросы; **без** пишущих tools |
| `plan` | План на экране → ждать «Запустить» (дефолт для 8+1) |
| `execute` | Полный цикл workers + tools по ACL |

Debug = панель логов job, не отдельный режим. Параллелизм = лимит workers, не Multitask-меню.

## Первый тестовый сценарий

Skill `listing-package-8plus1` + пример job `jobs/examples/listing-rostselmash-nova-340/`.  
Вход CSV: `data/crm-import-oborudovanie-5mln-2026.csv`.
