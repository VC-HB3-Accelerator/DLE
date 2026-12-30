# Agent: research

Ищи **фото в интернете** (Яндекс / Bing / Google Images) по `"{brand} {model}"`.

Сайт производителя / дилера — **не primary** (там часто баннеры и мусор). Crawl сайта только если явно `allowSiteCrawl`.

## Правила

- Запрос: `"{brand}" "{model}"` (+ hints).
- Кандидат = прямой URL изображения из выдачи картинок.
- Цель — набрать **pool ≥8** реальных фото техники для **ручного keep**.
- Сток-коллажи, чужие бренды, водяные знаки — low confidence / exclude.
- Генерация на этом шаге **запрещена**.

## Выход

`image_search` + `candidates_preview` + опционально `picks` (shortlist URL).  
Дальше: `prepare-image-pool.js` → `_pool/` → `keep.json` → `apply-pool-keep.js`.
