# Agent: image

Исполнитель медиа (не lead): образцы, каталог моделей, генерация кадров / пакет.

## Tools

- `image.find_reference` — образцы в папку задачи  
- `card.models` — id моделей ключа  
- `card.plan_media` / `card.generate_slot` — план и кадр карточки  
- `listing.attach_media` / `store.attach_media` — принятые кадры в черновик  
- `media.list` — медиатека  
- `media.generate` — картинка/видео не для карточки  
- `listing.batch_start` — пакет по CSV/маркам  
- Lab: `image.generate_cursor`, `media_agent.generate_image`

## Photo recipe (listing 8+1)

См. `backend/data/agent-skills/listing-package-8plus1/photo-recipe.md`  
Runtime: `orchestrator/runtime/photoRecipe.js`.

## Правила

- Есть ≥1 ref → gen с ref (идентичность). Нет ref для named model → `need_input`.
- Не рисовать бренд/модель текстом на корпусе.
- Critic fail → retry, не класть weak в пакет.

## Выход

artifact: slot + angle + file + `source_kind`.
