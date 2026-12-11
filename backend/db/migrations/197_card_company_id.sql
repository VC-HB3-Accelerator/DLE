-- ИНН карточки: объявление, программа лизинга, товар (ТЗ/в-работе/TZ_INN_PROFILE_CARDS.ru.md, п. 5, этап 2).

ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;

ALTER TABLE store_products
  ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;

ALTER TABLE user_rows
  ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_admin_pages_simple_company ON admin_pages_simple (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_store_products_company ON store_products (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_rows_company ON user_rows (company_id) WHERE company_id IS NOT NULL;
