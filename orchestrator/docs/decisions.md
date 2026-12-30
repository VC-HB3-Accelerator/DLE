# Decision records

Формат W11: `status proposed|active|superseded|rejected`. Конфликт active → `blocked_ask`.

| id | scope | status | decision | rationale | supersedes | review_after |
|---|---|---|---|---|---|---|
| ADR-001 | orchestrator.product | active | Оркестратор понимает задачу ОС и предлагает 2–3 варианта до execute | Снять хардкод 8+1 можно только после выбора варианта | | 2026-12-31 |
| ADR-002 | listing.keep_target | active | 8+1 — skill default, не константа runtime; keep_target и video берутся из выбранного plan option | Временный хардкод CSV=8 живёт только как fallback, если option не задал число | | 2026-10-31 |
| ADR-003 | router.models | active | Имена моделей только в orchModelRouter / Settings; lint W17 | Инцидент 22.09: списки в сервисах | | 2026-10-15 |
| ADR-004 | provider.discovery | active | Token Plan = compatible `/models`; paygo = native `/api/v1/models` + `/quotas` (не «остаток тарифа») | W03/W24 | | 2026-10-31 |
| ADR-005 | orch.chat | active | Беседа личная на `id`; editor не читает/пишет чужие реплики; функции — overlay `USE_ORCHESTRATOR` + права экрана | TZ_ORCHESTRATOR_CARDS §8.2–8.3; снимает TZ_MEDIA_AGENT §2.1 и AI §9 editor-only | TZ_MEDIA_AGENT v1 editor-only | 2026-10-31 |
| ADR-006 | orch.product | active | Карточка из описания (файлы+поиск→schema→медиа по параметрам человека). 8+1 — fallback. Изоляция чата раньше карточек | TZ_ORCHESTRATOR_CARDS §0, §11 | photos-first / listing-only startTurn | 2026-12-31 |
| ADR-007 | orch.text_decisions | proposed | Локальная Laya (`convaiinnovations/laya`, checkpoint multilingual) — кандидат текстовых развилок: intent чата, injection во внешнем тексте, поля черновика карточки, ранг `search.pages`. Пороги и веса в коде; низкая уверенность → `blocked_ask`. Jev (TypeSafe) — только если локальное качество на русских карточках слабо и состояние можно отдать наружу. Vision-критик кадров и генерация текста вне скоупа | Тот же контракт choice/score/noul, без генерации. Код не подключать до пробы. [TypeSafe](https://docs.typesafe.ai/introduction), [Laya](https://huggingface.co/convaiinnovations/laya) | | 2026-12-31 |
