-- Очередь инкрементального пререндера поисковых посадочных (TZ_FEED_LANDING_SEO_INCREMENTAL §4).

CREATE TABLE IF NOT EXISTS feed_landing_dirty (
  path_hash CHAR(40) PRIMARY KEY,
  canonical_path TEXT NOT NULL,
  dirty_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_landing_dirty_at
  ON feed_landing_dirty (dirty_at ASC);
