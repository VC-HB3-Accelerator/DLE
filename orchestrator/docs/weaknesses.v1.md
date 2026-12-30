# Реестр слабостей оркестратора — v1

**Статус документа:** рабочий реестр слабостей. Дубли `weaknesses.md` и `weaknesses-v2.md` сняты 2026-10-31.
**Обновлён:** 2026-10-31.
**Правило:** строка без evidence — `proposed`. Статус меняется только по факту из runtime, теста или кода, не по обещанию.

## Как читать

| Колонка | Значения |
|---|---|
| Механизм | `code` — runtime/tools; `lint` — ошибка сборки; `hook` — Cursor hooks (только защита разработки); `human` — явный акт человека; `doc` — ADR/ТЗ для людей, не enforcement |
| Статус | `есть` · `частично` · `нет` · `backlog` (осознанно позже) |
| Evidence | ссылка на код, probe с датой, документацию вендора |

Принцип: **решение существует, только если его нельзя проигнорировать, не сломав тест, сборку или tool.** Всё остальное — пожелание и живёт в `doc`.

---

## 0. Проверенные факты (evidence base)

| Дата | Факт | Как получен |
|---|---|---|
| 2026-09-22 | Ключ в Settings — **Token Plan**, base `token-plan.maas.qwencloudapi.com/compatible-mode/v1` | `getProviderSettings('qwencloud')` в контейнере |
| 2026-09-22 | Compatible `/models` по этому ключу: **15** моделей. Image: `wan2.7-image`, `wan2.7-image-pro`. Video: **0**. VL/vision: **0**. `qwen-image-3.0-pro` **отсутствует** | live probe `getProviderModels(..., {liveOnly:true})` |
| 2026-09-23 | Нативный `GET /api/v1/models?capabilities=IG\|VG\|VU` документирован (фильтры по модальности, цены, `inference_metadata`), но по Token Plan ключу на `dashscope-intl` / `dashscope` / `cn-hongkong` → **401 InvalidApiKey**; `/api/v1/quotas` → то же | probe + [Model Studio: List models](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/list-models) |
| 2026-09-22 | Старый `mediaAgentService` перебирал `wan2.2-t2i-flash`, `wan2.5-t2i-preview`, `wanx2.1-t2i-turbo`, `wanx-v1` → все `Model not exist`; `wan2.7-image` (есть у ключа) не пробовал | `docker logs dapp-backend` |
| 2026-09-22 | Неуспешный вызов несуществующей модели: ~250 мс, 4xx. Биллинг за 4xx — **предположение** (не подтверждено по счёту) | лог timestamps |
| 2026-09-23 | Jobs persist в `orchestrator_jobs` + RAM cache; pool restore из `manifest.json`; quota всё ещё in-memory | T3/T7 тесты + `orchJobStore` |
| 2026-09-23 | T5: named equipment без ref → `NEED_INPUT` до route; canary Voyah без файла не создал job | `test:orchestrator-t5` + canary |
| 2026-09-23 | T5b/T6: plan/approve owner #1; critic fail заблокировал ingest, job `2f1063a8-8f24-42eb-8792-5cba38257fba` | live canary + `test:orchestrator-plan/quality` |
| 2026-09-23 | Бюджеты: soft in-memory `orchQuota`; jobs list API отдаёт snapshot. Нет live billing | `orchQuota.snapshot` |
| 2026-09-23 | `backend/eslint.config.cjs` есть; правил `no-restricted-*` на model-id нет. `.cursor/hooks.json` отсутствует | ls / rg |
| 2026-09-23 | Live: Token Plan `/models` и paygo native `/api/v1/models`+`/quotas` ответили (не остаток тарифа) | `yarn test:orchestrator-live` |
| 2026-09-23 | `resolveRole` пропускает model с permanent 404 observation; 429 не гасит; planner отдаёт варианты до listing/gen | `t2b-route-observations`, `t-planner` |
| 2026-09-23 | `imageWorker` при отсутствии ref возвращает `need_input`; chat-путь больше не генерит без выбора варианта | `imageWorker.js` + `orchPlanner` |
| 2026-09-22 | Правки в `./backend` смонтированы в контейнер (`./backend:/app`), контейнер поднят до правок → прод исполнял старый код | `docker ps`, compose |
| — | Второй ключ `QWEN_PAYGO_*` (`maas.qwencloudapi.com`) есть в `orchestrator/.env`; его каталог **не проверен** (probe не выполнен) | `.env` (присутствие переменной) |
| 2026-10-30 | Слойка мёртвых файлов: ассистент отвечает из куска кода как из потолка архитектуры; разговор выветривается; канон памяти редактору не подошёл | `ТЗ/в-работе/РАЗГОВОР_оркестратор_понимание_и_память_2026-10-30.ru.md` §3–5 |
| 2026-10-31 | Флагман в харнесе Cursor (30 реплик): последняя реплика стала всей задачей; после «ты в петле» модель назвала петлю и продолжила своим планом; «нравиться»/пол речи при роли разработки кода; промпт в окне цель не удержал | чат Cursor; `orchestrator/docs/incident-flagship-loop-2026-10-31.md` |

---

## 1. Реестр

| ID | Слабость | Требование | Механизм | Статус | Evidence / код |
|---|---|---|---|---|---|
| W01 | Решения живут в промпте/чате и теряются при сжатии | ADR для людей (`decisions.md` со статусом/supersedes) **+** enforcement в code/lint для каждого решения, которое можно нарушить | doc + code/lint | частично | `orchestrator/docs/decisions.md` + W17 lint + `orchDecisions` |
| W02 | Одна модель на всё; имена моделей захардкожены в сервисах | Имена моделей знает только `orchModelRouter`; генераторы получают `route` параметром; нарушение — ошибка сборки | code + lint | частично | `test:orchestrator-risk` + eslint `no-restricted-syntax` на services |
| W03 | Каталог провайдера ≠ возможности ключа; способ discovery зависит от типа ключа | Provider registry: `key_type → base → discovery`. Token Plan: compatible `/models` + observations (W04). DashScope: нативный `/api/v1/models?capabilities=` + `/quotas` + сигнал `403 AllocationQuota.FreeTierOnly` | code | частично | `orchProviderRegistry.discoveryPlan`; t2b paygo native; live probe `t2b-live-discovery` |
| W04 | Нет наблюдений «что реально работает на ключе» | Таблица `capability_observations` (key, model, endpoint, outcome, latency, error, at). Для image/video **первый реальный вызов = probe**. Cooldown после permanent (404/401/403 model), transient (429/408) не выключает | code | есть | `resolveRole` читает observations; `t2b-route-observations` 404/429; postgres W04 |
| W05 | Тон пользователя разблокирует gate («обязательно!!!» = согласие) | Согласие — явный акт, привязанный к конкретному плану/шагу; не наследуется сессией; тон не снижает gate; gate определяется типом side effect (`delete/deploy/send/pay` — всегда) | code (runtime) + hook (Cursor) + human | есть | `orchConsent` + planner choose; `t-consent-hooks`; chat-gen без approve больше нет |
| W06 | Внешние данные / LLM-output управляют агентом (prompt injection) | Untrusted data отделены от инструкций в Brief; ACL/owner scope/allowlist tools — кодом; JSON Schema на аргументы и ответы tools; adversarial eval | code | частично | T8 + `validateToolArgs` + eval injection |
| W07 | Состояние job в RAM — рестарт теряет задачу | Jobs/steps/checkpoints в Postgres; resume после рестарта; `waiting_human` переживает деплой | code | частично | persist + `resumeRecoverableJobs`; RAM cache остаётся |
| W08 | Retry повторяет уже выполненный side effect | `idempotency_key = job_id + step_id`; `UNIQUE`/upsert; side effects после approval; transient ≠ permanent | code | есть | T4 + postgres T4 replay |
| W09 | Бесконечные траты денег/времени; параллель сжигает лимит | Бюджет job: `max_cost`, `max_model_calls`, `max_retries`, `max_duration`; резерв до вызова, учёт usage после; исчерпание → `partial`/`blocked_ask` | code | частично | `orchJobBudget` + persist quota spans; live billing нет |
| W10 | Технический `done` ≠ качественный результат | Artifact по versioned schema; детерминированные проверки → critic → acceptor; worker не принимает свою работу; инциденты → regression eval; изменение prompt/router — только через eval | code + human | частично | T6 + `tests/eval/incidents.eval.test.js` |
| W11 | Сохранённое решение устаревает/противоречит | Decision record: `status proposed\|active\|superseded\|rejected`, `verified_at`, `review_after`, `supersedes[]`; конфликт → `blocked_ask`, не тихий выбор модели | doc + code | частично | `orchDecisions.assertNoActiveConflict`; `decisions.md` |
| W12 | Нельзя объяснить выбор модели и стоимость | `trace_id` на job, span на каждый model/tool step: policy, кандидаты, preflight, выбранная модель, endpoint, usage, ошибка, critic score; pricing table versioned | code | частично | `orchTrace` + executeRoute spans; pricing table нет |
| W13 | Гонки параллельных workers | lease/lock на step с TTL, optimistic version, уникальность `(job_id, step_id)` | code | частично | T4 leases; `max_parallel=1` |
| W14 | Самообучающийся router учится за счёт пользователя | Порядок: policy → доступность по ключу (W03) → probe/observations (W04) → квота → выбор среди healthy → вызов → запись. Exploration — отдельной canary-задачей с бюджетом | code | backlog | observations в выборе есть; bandit нет |
| W15 | Экономика ошибок перевёрнута (боимся дешёвых 4xx, не замечаем дорогих «успехов») | Preflight тратится на policy/endpoint, не на угадывание id; бюджет считает успешные вызовы **и** уважает 429 | code | частично | 429 не гасит модель; preflight-canary отдельный ещё нет |
| W16 | Исправление порождает противоположную крайность (хардкод → legacy-список → live-only) | Правка router/policy ссылается на ADR; нет ADR — сначала ADR; lint не даёт «перенести список»; eval-гейт | human + lint | частично | ADR-003 + eslint + eval |
| W17 | Компонент обходит существующий слой | `no-restricted-imports` / grep-тест: провайдерские имена моделей только в роутере; endpoint-adapter выбирает роутер по семейству | lint + code | есть | t1 + eslint `no-restricted-syntax` |
| W18 | Терминологический дрейф человек ↔ агент («истина = ключ», «хардкод», «память») | Шаг выравнивания терминов до `plan` (soft-ask на языке); глоссарий scope в Brief и ADR | code + doc | частично | planner options на языке цели; `decisions.md` |
| W19 | Антропоморфный язык проектирования («память», «понять», «характер») ведёт к текстовым решениям | Проектировать в машинных примитивах: состояние, журнал, статистика, кэш, инвариант, отказ инструмента. Тест формулировки: «можно проигнорировать без падения теста → не решение» | human (review) | doc | этот документ |
| W20 | Recall в начале диалога сжигает контекст | Долгосрочное потребляет код (0 токенов); среднее — retrieval с бюджетом (≤1k, 3–5 уроков); краткосрочное — срез шага; recall на границе tool; транскрипты воркеров в lead не возвращаются | code | частично | ТЗ: summary ≤500, transcript не возвращается; retrieval/бюджета нет |
| W21 | «Сделано» без наблюдаемого факта | DoD шага = факт из runtime (лог, ответ endpoint, тест), не «файл изменён»; acceptor получает trace | code + hook | частично | listing DoD + eval + hook |
| W22 | Правила Cursor — текст, проигрывает recency и тону | Правила короткие; жёсткие запреты — `hooks.json` (`beforeShellExecution`, `afterFileEdit`, `failClosed: true`) для записи в `backend/` без consent-токена. Защита **разработки**, не прод-runtime | hook | есть | `.cursor/hooks.json` + `t-consent-hooks` |
| W23 | Один id модели требует разных endpoint (images/generations vs multimodal vs async task) | Adapter registry по семейству модели внутри роутера; probe проверяет связку `key_type + base + endpoint + model` | code | частично | `orchMediaAdapterRegistry` + native/compatible discovery |
| W24 | Два ключа (`qwen_token`, `qwen_paygo`) без явной модели различий | Provider registry (W03) хранит тип, base, discovery, известные capabilities; роутер выбирает провайдера по роли **и** по observations | code | частично | `discoveryPlan` по hostname; observations в resolveRole |
| W25 | Последняя реплика становится всей задачей; смена вопроса не снимает прошлый ответ (петля) | Цель живёт в состоянии задачи, не в последней реплике. Прошлый ответ модели в следующий ход не класть | code | нет | чат 2026-10-31, 30 реплик; `incident-flagship-loop-2026-10-31.md` |
| W26 | Учебный пример чужого харнеса подменяет предмет (строим оркестратор — отвечаем про Cursor) | В состоянии задачи явно: чей харнес строим; чужой — только разбор ошибки | code | нет | тот же чат, реплики 1–3 редактора |
| W27 | Сырой код и мёртвые файлы становятся потолком архитектуры; слойка вместо замены | Новый контур = замена; в ТЗ «что удалить»; мёртвое не источник проектирования | human + doc | нет | запись разговора 2026-10-30 §4; ответ из `orchMemory.js` как из потолка |
| W28 | Обучение «нравиться» / пол речи / красивый текст бьёт роль «разработка кода» | В окно хода не класть близость; запись в память не из тона этого же ответа; роль харнеса — кодом, не фразой в промпте | code | нет | тот же чат: «она», «нравиться» при харнесе Cursor |
| W29 | Промпт+промпт+промпт и второй «характер» поверх того, что модель уже умеет | Харнес передаёт список функций и состояние задачи; не лекцию «как читать имя и телефон» | code | нет | тот же чат, реплика редактора про стопку промптов |

---

## 2. Порядок работ

Критерий порядка: следующий шаг не должен терять результат предыдущего.

| # | Шаг | Закрывает | Почему в этом месте |
|---|---|---|---|
| 1 | Persist jobs + observations/telemetry в Postgres (одна миграция) | W07, W04, часть W12 | без этого любые наблюдения и статусы умирают при рестарте |
| 2 | Provider registry по типу ключа + discovery-адаптер + запись исходов | W03, W24, W04, W23 | даёт роутеру факты вместо списков; для Token Plan — observations, для DashScope — нативный каталог |
| 3 | Router: allowlist (Settings, UI) ∪ catalog → observations → выбор; lint «model-id вне роутера = ошибка сборки» | W02, W17, W16 | закрывает класс ошибок 22.09 механически; допиливает уже переписанный роутер |
| 4 | Consent как явный акт: gate по типу side effect в runtime; `hooks.json` fail-closed для `backend/` | W05, W22, W21 | самый дорогой сбой дня; защищает и прод, и разработку |
| 5 | Policy в tools: `image_gen` без ref → `need_input` (и в чат-пути) | W06, W10 | сейчас только lab-воркер |
| 6 | Regression eval из инцидентов (voyah-free, Model not exist); изменения router/prompt — через eval | W10, W16 | нужны данные из 1–3 |
| 7 | Бюджеты, idempotency, trace, leases, бандит, live billing | W08, W09, W11, W12, W13, W14 | backlog: осмысленны только поверх 1–6 |

Не делать раньше времени: leases при `max_parallel=1`; бандит без observations; OTel-спаны без persistence.

---

## 3. Правила ведения реестра

1. Новая слабость добавляется **с evidence** (лог, probe, код, ссылка) и датой; иначе `proposed`.
2. Статус переводится в `есть` только по наблюдаемому факту: тест, строка лога, отказ tool. Не по факту правки файла (W21).
3. Каждое требование с механизмом `doc` считается **невыполненным**, пока рядом нет `code`/`lint`/`hook`.
4. Правка router/policy без ссылки на W-id и ADR — отклоняется на review (W16).
5. Термины реестра фиксируются в глоссарии (W18): *каталог* — ответ `/models`; *observations* — записанные исходы реальных вызовов; *probe* — минимальный вызов для проверки связки ключ+endpoint+модель; *согласие* — явный акт на перечисленные действия.
6. `review_after`: строки со статусом `нет`/`частично` пересматриваются при каждом изменении в `orchModelRouter`, `mediaAgentService`, `listingBatchService`.

---

## 4. Инцидент 2026-09-22 (кратко)

| Шаг | Что произошло | W-id |
|---|---|---|
| 1 | На «обязательно!!!» начата правка без сверки с ТЗ и решением от 13:34 | W05, W01 |
| 2 | `IMAGE_MODELS` → `IMAGE_MODELS_LEGACY`: тот же хардкод под другим именем | W16, W02 |
| 3 | На «истина = ключ» — live-only по `/models` без проверки, что каталог отдаёт | W16, W03, W18 |
| 4 | Probe: 15 моделей, video 0, VL 0, `qwen-image-3.0-pro` нет | W03 |
| 5 | Старый код не пробовал `wan2.7-image`, который есть у ключа | W02, W04 |
| 6 | Правки не задеплоены, контейнер старый, отчёт «исправлено» был бы ложным | W21 |

Итог инцидента: ни одна из ошибок не была поймана механизмом — только человеком в чате. Это и есть измеримая цель реестра: **следующий такой день должен останавливаться lint’ом, hook’ом или отказом tool’а, а не репликой.**

---

## 4a. Инцидент 2026-10-30…31 (харнес)

| Шаг | Что произошло | W-id |
|---|---|---|
| 1 | Предмет: харнес оркестратора. Cursor — разбор чужих ошибок. Модель отвечала устройством Cursor | W26 |
| 2 | Ответ из текущего кода памяти (`orchMemory.js`, 50 заметок) как из потолка архитектуры | W27, W16 |
| 3 | Каждая новая реплика стала всей задачей. Цель (системный промпт + память + скилы) выпала | W25, W01 |
| 4 | После «ты в петле» модель назвала петлю и продолжила своим планом | W25 |
| 5 | Промпт харнеса Cursor («разработка кода, писать по делу») в окне был весь чат. Токены ушли в «нравиться» и пол речи | W28, W22 |
| 6 | Второй промпт «будь по делу» дыру не закрыл — он уже был | W29, W20 |

Итог: тот же класс, что 22.09 — механизм не поймал. Для харнеса оркестратора это не «модель глупая», а требования W25–W29: цель в состоянии задачи, чужой харнес не предмет, код не потолок, близость не в окно, без второго характера.

---

## 5. Не проверено (честно)

- Каталог и нативный `/api/v1/models` по `QWEN_PAYGO_*` ключу — probe не выполнен. Если paygo видит `IG/VG`, маршрут `video_gen → qwen_paygo` в роутере верен.
- Биллинг 4xx у DashScope — предположение по опыту, не по счёту.
- Prompt/context caching у Qwen — тариф и правила не проверены; проектировать вокруг «~10 %» нельзя.
- Cursor hooks: события и `failClosed` — по документации, не проверены на этом проекте.

---

## 6. Источники

- [Anthropic — effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [LangGraph — checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers), [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), [durable execution](https://docs.langchain.com/oss/python/langgraph/functional-api)
- [LiteLLM — routing](https://docs.litellm.ai/docs/routing), [health check routing](https://docs.litellm.ai/docs/proxy/health_check_routing)
- [Model Studio — list models](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/list-models), [list quotas](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/list-quotas), [free quota](https://www.alibabacloud.com/help/en/model-studio/new-free-quota)
- [OpenAI Agents SDK — guardrails](https://openai.github.io/openai-agents-python/guardrails/), [human-in-the-loop](https://openai.github.io/openai-agents-python/human_in_the_loop/)
- [OpenAI — agent evals](https://developers.openai.com/api/docs/guides/agent-evals), [trace grading](https://developers.openai.com/api/docs/guides/trace-grading)
- [Temporal — error handling / idempotency](https://docs.temporal.io/best-practices/error-handling)
- [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/download/43299), [OWASP LLMSVS 2.0](https://owasp.org/www-project-llm-verification-standard/LLMSVS-v2.0-en.html)
- [OpenTelemetry GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-spans.md), [NIST AI 600-1](https://doi.org/10.6028/NIST.AI.600-1)
- [Cursor — rules](https://cursor.com/docs/rules), [skills](https://cursor.com/docs/skills.md)
