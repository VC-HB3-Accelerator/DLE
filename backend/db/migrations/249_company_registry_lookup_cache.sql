-- UP: кэш lookup ИНН → registry (TTL в expires_at)
CREATE TABLE IF NOT EXISTS company_registry_lookup_cache (
  inn VARCHAR(12) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  ok BOOLEAN NOT NULL DEFAULT false,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (inn, provider)
);

CREATE INDEX IF NOT EXISTS idx_company_registry_lookup_cache_expires
  ON company_registry_lookup_cache (expires_at);

-- DOWN
-- DROP TABLE IF EXISTS company_registry_lookup_cache;
