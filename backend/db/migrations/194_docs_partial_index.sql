-- Документы (не статьи блога) — десятки строк среди миллионов карточек; без индекса
-- /api/pages/public/structure и /public/all каждый раз читают всю admin_pages_simple.
-- Условие должно совпадать с WHERE в routes/pages.js, иначе планировщик индекс не возьмёт.
-- На проде индекс создан вручную через CREATE INDEX CONCURRENTLY; миграция идёт в транзакции, поэтому без CONCURRENTLY.
CREATE INDEX IF NOT EXISTS idx_admin_pages_docs
  ON admin_pages_simple (category, order_index)
  WHERE (show_in_blog IS NULL OR show_in_blog = FALSE);
