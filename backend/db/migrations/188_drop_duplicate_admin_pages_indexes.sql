-- Дубли индексов admin_pages_simple: idx_pages_* (миграции 085/090) повторяют
-- idx_admin_pages_simple_category / _parent_id (миграция 102) — то же определение.

DROP INDEX IF EXISTS idx_pages_category;
DROP INDEX IF EXISTS idx_pages_parent_id;
