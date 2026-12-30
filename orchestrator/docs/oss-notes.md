# OSS notes (OpenClaw / Hermes / аналоги)

Читать паттерны — да. Ставить в прод B2-B4 — нет.

## Взяли в наши контракты

- leaf-only spawn, `max_spawn_depth=1` (TZ §4.5)
- artifact = сжатый итог, не полный лог
- `cancel_step` / `cancel_job`
- фоновый poll долгих steps
- skills как Markdown; единый каталог ОС
- явный trust boundary: у нас multi-tenant ACL, не «все trusted operators»

## Не берём

- curl|bash install
- чужие skill marketplaces
- self-mutating skills без approve
- messenger gateway как ядро Studio
- CVE-heavy channel plugins без нужды

Ссылки для любопытства (не зависимости):

- https://github.com/openclaw/openclaw
- https://github.com/NousResearch/hermes-agent
