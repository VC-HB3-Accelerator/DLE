# Local orchestrator runtime

Контракт сейчас: **CSV → интернет-картинки → `_pool/` → ручной `keep` → `_selected/`**.  
Генерация — позже, только от выбранных фото.

```bash
# Пул из Яндекс/Bing/Google Images
node orchestrator/runtime/prepare-image-pool.js \
  --brand "КАМАЗ" --model "65115" --limit 16

# Правьте keep.json → keep: ["01.jpg", "03.jpg", ...]

node orchestrator/runtime/apply-pool-keep.js \
  --album orchestrator/workspace/pool-камаз-65115
```

Research (`agents/research.js`): primary = `imageSearch.js`; crawl сайта только с `allowSiteCrawl: true`.

Старый Cursor/Wan gen (`prepare-compact-album`, `finish-cursor-gens`) — не использовать, пока keep-пул не принят.
