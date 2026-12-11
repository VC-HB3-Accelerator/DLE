-- migrate:no-transaction

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_listing_draft_publish_jobs_active_publishing_owner
  ON listing_draft_publish_jobs (owner_user_id)
  WHERE status IN ('pending', 'running') AND phase = 'publishing';

-- DOWN
-- DROP INDEX CONCURRENTLY IF EXISTS idx_listing_draft_publish_jobs_active_publishing_owner;
