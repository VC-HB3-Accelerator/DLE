-- UP Migration
-- migrate:no-transaction
-- Sitemap: карточки ленты без noindex. Пока их нет, индекс пустой; растёт только с открытыми для поиска пачками.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_pages_blog_indexable_id
  ON admin_pages_simple (id)
  WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE
    AND (seo->>'noindex') IS DISTINCT FROM 'true';

-- DOWN Migration
-- DROP INDEX CONCURRENTLY IF EXISTS idx_admin_pages_blog_indexable_id;
