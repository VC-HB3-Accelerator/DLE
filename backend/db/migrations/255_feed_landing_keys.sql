-- Migration: 255_feed_landing_keys
-- Description: Справочник комбинаций поисковых посадочных (инкремент, без UNION в dirty)
-- Date: 2026-11-09
-- ТЗ: ТЗ/новые/TZ_FEED_LANDING_KEYS.ru.md

CREATE TABLE IF NOT EXISTS feed_landing_keys (
  path_hash CHAR(40) PRIMARY KEY,
  canonical_path TEXT NOT NULL,
  shape TEXT NOT NULL CHECK (shape IN ('buy', 'leasing')),
  section TEXT NOT NULL,
  type TEXT NOT NULL,
  region TEXT NOT NULL,
  condition TEXT NOT NULL,
  availability TEXT,
  city TEXT,
  listing_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_landing_keys_count
  ON feed_landing_keys (listing_count DESC)
  WHERE listing_count >= 3;

CREATE INDEX IF NOT EXISTS idx_feed_landing_keys_updated
  ON feed_landing_keys (updated_at DESC);

COMMENT ON TABLE feed_landing_keys IS 'Поисковый набор посадочных: грани фильтров + COUNT; hot path без полного UNION';
