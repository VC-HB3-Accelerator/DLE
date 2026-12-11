-- Полный индекс ленты по listing_fresh_at после бэкфилла (ворота 243).
-- migrate:no-transaction

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_pages_blog_feed_fresh_keyset
  ON admin_pages_simple (
    listing_fresh_at DESC,
    (COALESCE(order_index, 0)) ASC,
    id DESC
  )
  WHERE visibility = 'public'
    AND status = 'published'
    AND show_in_blog = TRUE;
