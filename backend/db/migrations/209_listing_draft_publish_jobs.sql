-- Durable bulk publication of listing drafts with a separate SEO phase.

CREATE TABLE IF NOT EXISTS listing_draft_publish_jobs (
  id BIGSERIAL PRIMARY KEY,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  phase VARCHAR(24) NOT NULL DEFAULT 'publishing',
  requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  selection_mode VARCHAR(16) NOT NULL DEFAULT 'explicit',
  expired_only BOOLEAN NOT NULL DEFAULT FALSE,
  listing_term_days SMALLINT NOT NULL DEFAULT 7,
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  published_count INTEGER NOT NULL DEFAULT 0,
  pending_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  skipped_catalog_count INTEGER NOT NULL DEFAULT 0,
  seo_total INTEGER NOT NULL DEFAULT 0,
  seo_processed INTEGER NOT NULL DEFAULT 0,
  seo_ready INTEGER NOT NULL DEFAULT 0,
  seo_failed INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  publish_finished_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CONSTRAINT listing_draft_publish_jobs_status_check
    CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled')),
  CONSTRAINT listing_draft_publish_jobs_phase_check
    CHECK (phase IN ('publishing', 'seo', 'done')),
  CONSTRAINT listing_draft_publish_jobs_selection_check
    CHECK (selection_mode IN ('explicit', 'all')),
  CONSTRAINT listing_draft_publish_jobs_term_check
    CHECK (listing_term_days IN (0, 7, 30))
);

CREATE TABLE IF NOT EXISTS listing_draft_publish_job_items (
  job_id BIGINT NOT NULL REFERENCES listing_draft_publish_jobs(id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL,
  publish_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  skip_reason VARCHAR(32),
  skip_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  seo_status VARCHAR(24) NOT NULL DEFAULT 'waiting',
  seo_error TEXT,
  processed_at TIMESTAMPTZ,
  seo_processed_at TIMESTAMPTZ,
  PRIMARY KEY (job_id, page_id),
  CONSTRAINT listing_draft_publish_job_items_publish_check
    CHECK (publish_status IN ('pending', 'published', 'moderation', 'skipped')),
  CONSTRAINT listing_draft_publish_job_items_seo_check
    CHECK (seo_status IN ('waiting', 'pending', 'ready', 'failed', 'skipped'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_draft_publish_jobs_active_owner
  ON listing_draft_publish_jobs (owner_user_id)
  WHERE status IN ('pending', 'running');

CREATE INDEX IF NOT EXISTS idx_listing_draft_publish_jobs_created
  ON listing_draft_publish_jobs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_draft_publish_job_items_publish
  ON listing_draft_publish_job_items (job_id, publish_status, page_id);

CREATE INDEX IF NOT EXISTS idx_listing_draft_publish_job_items_seo
  ON listing_draft_publish_job_items (job_id, seo_status, page_id);

-- DOWN
-- DROP TABLE IF EXISTS listing_draft_publish_job_items;
-- DROP TABLE IF EXISTS listing_draft_publish_jobs;
