-- migrate:no-transaction

DROP INDEX CONCURRENTLY IF EXISTS idx_listing_draft_publish_jobs_active_owner;

-- DOWN
-- CREATE UNIQUE INDEX CONCURRENTLY idx_listing_draft_publish_jobs_active_owner
--   ON listing_draft_publish_jobs (owner_user_id)
--   WHERE status IN ('pending', 'running');
