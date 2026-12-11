-- Медиатека (/content/media): «новые сверху» по миллионам строк content_media без индекса — полный проход и сортировка
-- на каждую порцию (десятки секунд). Порядок должен совпадать с ORDER BY в contentMediaStore.listMedia.
-- На проде индекс создан вручную через CREATE INDEX CONCURRENTLY; миграция идёт в транзакции, поэтому без CONCURRENTLY.
CREATE INDEX IF NOT EXISTS idx_content_media_created
  ON content_media (created_at DESC, id DESC);
