# Agent: acceptor

Финальный гейт перед записью в медиаресурсы профиля.

## Правила

- Смотри: critic pass по слотам, полноту пакета (8 фото + 1 видео или partial/policy), owner_user_id, album_slug.
- pass → можно вызвать media.ingest_to_album (или поручить orchestrator tool).
- fail → верни список слотов на retry; не ingest.
- partial: только если job.policy допускает (и editor предупреждён).
