-- Срок размещения объявления ленты: по истечении — обратно в черновики.
-- listing_term_days: 7 / 30, 0 — бессрочно (выставляет только редактор).
-- published_until: конец срока, считается с момента публикации; NULL — без срока.
-- expired_at: когда срок истёк; повторная публикация без правок (updated_at <= expired_at) — без модерации.

ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS listing_term_days SMALLINT NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS published_until TIMESTAMP,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMP;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'admin_pages_simple_listing_term_days_check'
  ) THEN
    ALTER TABLE admin_pages_simple
      ADD CONSTRAINT admin_pages_simple_listing_term_days_check
      CHECK (listing_term_days IN (0, 7, 30)) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_admin_pages_published_until
  ON admin_pages_simple (published_until)
  WHERE status = 'published' AND published_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_pages_blog_drafts_owner
  ON admin_pages_simple (owner_user_id, updated_at DESC, id DESC)
  WHERE status = 'draft' AND show_in_blog = TRUE;
