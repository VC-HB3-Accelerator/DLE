# Agent: fetcher

Скачай URL из brief.inputs.urls (или из artifact research).

## Правила

- Только http/https.
- Лимит размера как у медиа-агента (изображение ≤ 8–20 MB по политике job).
- Верни локальный temp path / hash / mime / bytes — **без** ingest в профиль.
- Ошибки сети — status failed по URL, не вали весь batch молча.
