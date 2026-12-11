-- Persisted jobs for "Обновить из реестра" so interrupted DaData refreshes
-- continue automatically after backend restart.

CREATE TABLE IF NOT EXISTS company_registry_refresh_jobs (
  id UUID PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled')),
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_ids INTEGER[] NOT NULL DEFAULT '{}',
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_sample JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS company_registry_refresh_jobs_status_idx
  ON company_registry_refresh_jobs (status, created_at);
