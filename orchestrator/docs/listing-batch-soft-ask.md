# Listing media batch + soft-ask

Контракт: `schemas/listing-batch-job.schema.json`  
Runtime helpers: `runtime/listingBatchJob.js` + backend `listingBatchService.js`  
Image model (lab): **`qwen-image-3.0-pro`** (`QWEN_IMAGE_MODEL`)

## Идея

1. Editor кидает файл (CSV/список brand+model) + промпт.
2. Job `listing_media_batch` идёт **по targets** (по умолчанию 1 параллельно).
3. На каждый target: **soft-ask brief** (поколение/цвет) → internet pool **по 8 ракурсам** → **soft-ask keep** → i2i по recipe → critic → ingest.
4. Soft-ask: UI; если человек **молчит** `timeout_sec` → `continue_policy=auto`.
5. Keep: можно удалить несколько фото разом (мультивыбор) → один refill.

## Фазы cursor

`parse → soft_ask_brief → search_pool → soft_ask_keep → generate → critic → ingest → next → done`

## Soft-ask brief

До поиска: цвет из конфига; **поколение/годы — варианты от LLM** (`qwen`/`deepseek`, JSON), при сбое — общие бакеты лет (без хардкода марки). Ответ → `target.brief` → query пула.

## Model router (B) + soft quota (C stub)

- `backend/services/orchModelRouter.js` — роли `brief_chat | critic_vision | image_gen | video_gen` → Settings/модель/fallback.
- `backend/services/orchQuota.js` — дневные soft-лимиты in-memory (не биллинг API).
- Capabilities: `GET /api/media-agent/orch/capabilities` → `routing.roles` + `quota`.

## spawn_agent (D)

Lead listing batch делегирует leaf workers (`backend/services/orchSpawn.js`):

1. `research` — интернет-пул  
2. `image` — i2i по recipe + model router  
3. `critic` — vision QA  
4. `ingest` — ORIGINAL → `content_media` + mirror `owners/{id}/listings/{slug}/`  

`spawn_role=leaf` только; leaf не может spawn. Child steps видны в `batch.child_steps`.
