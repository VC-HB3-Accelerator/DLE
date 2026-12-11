-- UP Migration
-- migrate:no-transaction
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_pages_blog_title_trgm
  ON admin_pages_simple USING gin (title gin_trgm_ops)
  WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE;

-- DOWN Migration
-- DROP INDEX CONCURRENTLY IF EXISTS idx_admin_pages_blog_title_trgm;
