-- Поиск документов по названию (вход, согласия, юр. шаблоны) — без индекса полный просмотр admin_pages_simple.
-- hash, а не btree: названия карточек почти уникальны, btree по title в разы больше.
-- На проде индексы созданы вручную через CREATE INDEX CONCURRENTLY; миграция идёт в транзакции, поэтому без CONCURRENTLY.
CREATE INDEX IF NOT EXISTS idx_admin_pages_simple_title_hash
  ON admin_pages_simple USING hash (title);

-- Очистка просроченных незавершённых загрузок (contentMediaStore) без просмотра всей content_media.
CREATE INDEX IF NOT EXISTS idx_content_media_pending_expires
  ON content_media (expires_at)
  WHERE status = 'pending' AND expires_at IS NOT NULL;

-- Не используются запросами, только замедляют импорт медиа.
DROP INDEX IF EXISTS idx_content_media_type;
DROP INDEX IF EXISTS idx_content_media_author;
DROP INDEX IF EXISTS idx_content_media_created;
