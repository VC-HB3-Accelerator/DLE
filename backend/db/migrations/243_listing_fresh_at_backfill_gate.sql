-- Ворота после батчевого бэкфилла listing_fresh_at (scripts/backfillListingFreshAt.js).
-- migrate:no-transaction
-- Не делать полный UPDATE здесь: одна транзакция с ALTER/массовым UPDATE блокирует сайт.
-- Малый хвост (не больше 1000 строк, например на чистой БД) заполняется здесь,
-- большой хвост по-прежнему останавливает накатку и требует батчевого скрипта.

DO $$
DECLARE
  pending_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO pending_count
  FROM admin_pages_simple
  WHERE show_in_blog = TRUE AND listing_fresh_at IS NULL;

  IF pending_count > 1000 THEN
    RAISE EXCEPTION
      'listing_fresh_at: остались NULL у show_in_blog (%). Сначала: node scripts/backfillListingFreshAt.js',
      pending_count;
  ELSIF pending_count > 0 THEN
    UPDATE admin_pages_simple
    SET listing_fresh_at = COALESCE(updated_at, created_at, NOW())
    WHERE show_in_blog = TRUE AND listing_fresh_at IS NULL;
  END IF;
END $$;
