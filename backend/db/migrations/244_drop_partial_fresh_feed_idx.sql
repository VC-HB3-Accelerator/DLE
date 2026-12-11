-- Снять частичный индекс 241 (предикат listing_fresh_at IS NOT NULL).
-- migrate:no-transaction
-- Одна команда на файл: CONCURRENTLY нельзя в multi-statement/транзакции.

DROP INDEX CONCURRENTLY IF EXISTS idx_admin_pages_blog_feed_fresh_keyset;
