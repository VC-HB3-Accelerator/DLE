-- UP Migration
-- migrate:no-transaction
DROP INDEX CONCURRENTLY IF EXISTS idx_admin_pages_blog_feed_new_keyset;

-- DOWN Migration
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_pages_blog_feed_new_keyset
--   ON admin_pages_simple (created_at DESC, (COALESCE(order_index, 0)) ASC, id DESC)
--   WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE;
