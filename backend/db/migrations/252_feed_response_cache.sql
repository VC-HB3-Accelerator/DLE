-- L2 кэш ответов ленты/каталога (переживает recreate backend). TTL в expires_at.
-- Ключ канонический: namespace + canonical JSON (см. feedCacheService).

CREATE TABLE IF NOT EXISTS feed_response_cache (
  cache_ns TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (cache_ns, cache_key)
);

CREATE INDEX IF NOT EXISTS idx_feed_response_cache_expires
  ON feed_response_cache (expires_at);

-- DOWN
-- DROP TABLE IF EXISTS feed_response_cache;
