-- Лента /blog и порции для ботов: «новые» по created_at без сортировки всех видимых карточек.
-- Предикат совпадает с условием видимости в ленте (visibility/status/show_in_blog).

CREATE INDEX IF NOT EXISTS idx_admin_pages_blog_feed_created
  ON admin_pages_simple (created_at DESC, id DESC)
  WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE;

CREATE INDEX IF NOT EXISTS idx_admin_pages_blog_feed_section_created
  ON admin_pages_simple (catalog_section_id, created_at DESC, id DESC)
  WHERE visibility = 'public' AND status = 'published' AND show_in_blog = TRUE;
