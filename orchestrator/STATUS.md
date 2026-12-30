# STATUS — лаборатория оркестратора

| Поле | Значение |
|---|---|
| Phase | Каркас 0–7 в дереве. Волна A — живая карточка Studio; волна B — ведущий на языке |
| Updated | 2026-09-24 |

## Сделано здесь

- [x] Дерево local `orchestrator/`
- [x] Model router by role + adapter registry + observations (T1–T2)
- [x] Durable jobs/steps в PostgreSQL (T3)
- [x] Idempotency, leases, media effects (T4)
- [x] T5: named equipment без ref → `NEED_INPUT` до route/API
- [x] T5b: `run_mode` ask\|plan\|execute; plan default; approvals; owner #1
- [x] T6/T9: critic + acceptor блокируют ingest; неполный пакет не `done`
- [x] T7: persist pool, cancel owner-only, ingest `assertJobActive`, startup resume
- [x] CSV/website parse, 8-angle image worker, video worker, jobs list API/UI, folders, quota snapshot
- [x] T8: trusted/untrusted Brief, schema, `tools_allow` = brief ∩ registry ∩ catalog
- [x] CSV upload + owner picker; album manifest `publish_allowed:false`; site crawl same-host
- [x] 8+1 DoD `video_or_asked`; ask/skip после 8 accepted; seed canary без auto-i2v
- [x] Budget reserve/commit/release + spans; in-memory file registry
- [x] Live canary 2026-09-23 job `2f1063a8-8f24-42eb-8792-5cba38257fba` (профиль #1, 1 кадр)
- [x] Live 8+1 canary 2026-09-23 job `06d8869f-71e9-40a9-84e4-f5212d5e3210` (профиль #1, CSV без seed)

## Live canary (не публиковать, не удалять)

- Без ref: `NEED_INPUT`, job/batch не созданы
- С ref Toyota Land Cruiser seed + approve plan: `wan2.7-image` / `multimodal_image`
- Critic `0/1 pass` → acceptor blocked → ingest не вызывался → status `failed`
- Owner/target = 1, approval `approved` по `plan_version=1`

## Live 8+1 canary `06d8869f-71e9-40a9-84e4-f5212d5e3210` (не публиковать, не удалять)

- UI Studio не кликался: `cursor-ide-browser` tools пустые; тот же контракт через `startTurn` / `decideBatchPlan` / `respondBatch`
- Текст без CSV/фото → `NEED_INPUT`
- CSV `Toyota,Land Cruiser` без seed → `plan` / `approve_plan` / approval `approved`; `seed_pool_id` нет; `keep_target=8`
- Первый заход `8b498595-…` упал на lease research (двойной search) — job не удалять
- Пул 8 keep → 8 gen (`critic 6/8 pass`) → acceptor `accepted=false` (`critic_rejected_file`, `critic_status:partial`, `image_fallback_or_failed`)
- `ask_video` не открывался; ingest `0`; `content_media` по album 0; `publish_allowed: false`
- Owner/target = 1

## Ещё не в прод

- [x] Observations читаются в `resolveRole` (404 гасит связку, 429 нет); quota/trace spans → Postgres (180)
- [x] Discovery: Token Plan compatible `/models`; paygo native `/api/v1/models` + `/quotas`
- [x] Lead planner: 2–3 варианта до execute; 8+1 = выбранный option (`keep_target`/`video`)
- [x] Consent + `.cursor/hooks.json` fail-closed на `backend/`
- [x] Tool JSON required-schema + regression eval инцидентов
- [x] Decision records + job budget → `blocked_ask`
- [ ] Полный live 8 accepted + skip/gen video + ingest (не цель closeout)
- [ ] Live billing по данным провайдера
- [ ] Async child steps / await_steps poll
- [ ] Publish catalog card из album

## Где остановились

Каркас (задача, согласие, журнал моделей, личный чат, срезы 0–7) — в дереве.  
Живой чат вечером сломался: «обьявления» → гейт исходника; план крутился как «Готовлю…».

**Верная постановка:** файлы + поиск → описание по схеме → человек задаёт число/размер/видео **и модель с ключа** → черновик, не выкладка. Сначала язык, не генерация.

A2 (2026-09-24): ключ беседы выдаёт сервер. Старый браузерный ключ пользователя 1 заменён на серверный, владелец и 7 сообщений на месте. Ход в Studio после этого ещё не прогонялся.

Живое ТЗ карточек: `ТЗ/в-работе/TZ_ORCHESTRATOR_CARDS.ru.md`.  
История срезов сентября: `orchestrator/docs/архив/`.  
Не начинать новый прогон 8+1. Пробные задачи не публиковать и не удалять.
