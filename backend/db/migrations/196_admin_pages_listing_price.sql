-- UP Migration
-- Цена объявления ленты (отображение в карточке; фильтры по цене — позже).

ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS listing_price TEXT NULL;

COMMENT ON COLUMN admin_pages_simple.listing_price IS
  'Необязательная цена объявления ленты (свободный текст, до 120 символов).';

UPDATE admin_pages_simple
SET listing_price = LEFT(NULLIF(TRIM(settings->>'listing_price'), ''), 120)
WHERE settings ? 'listing_price'
  AND NULLIF(TRIM(settings->>'listing_price'), '') IS NOT NULL
  AND (listing_price IS NULL OR TRIM(listing_price) = '');

UPDATE admin_pages_simple
SET settings = settings - 'listing_price'
WHERE settings ? 'listing_price';

-- DOWN Migration
-- ALTER TABLE admin_pages_simple DROP COLUMN IF EXISTS listing_price;
