-- UP: прогоны enrich_contact → propose (без записи в CRM до Accept)
CREATE TABLE IF NOT EXISTS contact_parse_runs (
  id SERIAL PRIMARY KEY,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  trigger VARCHAR(32) NOT NULL DEFAULT 'manual',
  requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_ids INTEGER[],
  registry_provider VARCHAR(64) NOT NULL DEFAULT '',
  registry_fallback VARCHAR(255) NOT NULL DEFAULT '',
  keep_raw VARCHAR(16) NOT NULL DEFAULT 'off',
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  succeeded INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  proposals_count INTEGER NOT NULL DEFAULT 0,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_contact_parse_runs_created
  ON contact_parse_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_parse_runs_status
  ON contact_parse_runs (status);

CREATE TABLE IF NOT EXISTS contact_parse_proposals (
  id SERIAL PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES contact_parse_runs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  field VARCHAR(32) NOT NULL,
  verdict VARCHAR(64) NOT NULL,
  before_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  source VARCHAR(64) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_contact_parse_proposals_run
  ON contact_parse_proposals (run_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_contact_parse_proposals_status
  ON contact_parse_proposals (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_parse_proposals_user
  ON contact_parse_proposals (user_id, status);

-- DOWN
-- DROP TABLE IF EXISTS contact_parse_proposals;
-- DROP TABLE IF EXISTS contact_parse_runs;
