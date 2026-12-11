-- Обезличенная аналитика посещений публичных страниц.
-- IP, user-agent и идентификаторы аккаунтов не сохраняются.

CREATE TABLE IF NOT EXISTS traffic_visitors (
  visitor_hash CHAR(64) PRIMARY KEY,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS traffic_page_views (
  id BIGSERIAL PRIMARY KEY,
  visitor_hash CHAR(64) NOT NULL REFERENCES traffic_visitors(visitor_hash) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  page_path TEXT NOT NULL,
  referrer_host TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  device TEXT NOT NULL CHECK (device IN ('desktop', 'mobile', 'tablet'))
);

CREATE INDEX IF NOT EXISTS traffic_page_views_viewed_at_idx
  ON traffic_page_views (viewed_at);
CREATE INDEX IF NOT EXISTS traffic_page_views_path_viewed_idx
  ON traffic_page_views (page_path, viewed_at);
CREATE INDEX IF NOT EXISTS traffic_page_views_visitor_viewed_idx
  ON traffic_page_views (visitor_hash, viewed_at);
