-- Свежесть размещения для ленты / поисковых посадочных (TZ_FEED_LANDING_SEO_INCREMENTAL).
-- Только колонка. Чтение через COALESCE(listing_fresh_at, created_at) — без полного UPDATE
-- на 1.5M строк в одной транзакции (AccessExclusiveLock после ALTER блокировал сайт).

ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS listing_fresh_at TIMESTAMPTZ NULL;
