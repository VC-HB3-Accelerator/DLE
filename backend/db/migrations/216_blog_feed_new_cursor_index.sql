-- UP Migration
-- migrate:no-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_pages_blog_feed_new_cursor
  ON admin_pages_simple (created_at DESC, (-COALESCE(order_index, 0)) DESC, id DESC)
  WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE;

-- DOWN Migration
-- DROP INDEX CONCURRENTLY IF EXISTS idx_admin_pages_blog_feed_new_cursor;
