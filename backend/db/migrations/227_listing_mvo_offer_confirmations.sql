-- Персональное подтверждение заполненной оферты МВО для объявлений.
-- ТЗ/в-работе/TZ_LISTING_MVO_OFFER_CONFIRMATION.ru.md

CREATE TABLE IF NOT EXISTS listing_mvo_offer_confirmations (
  id BIGSERIAL PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES admin_pages_simple(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  requested_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  method VARCHAR(16) NOT NULL CHECK (method IN ('direct', 'email')),
  status VARCHAR(16) NOT NULL CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  recipient_email_encrypted TEXT NOT NULL,
  recipient_email_hash CHAR(64) NOT NULL,
  recipient_domain_encrypted TEXT NOT NULL,
  token_hash CHAR(64) UNIQUE,
  offer_html_encrypted TEXT NOT NULL,
  offer_hash CHAR(64) NOT NULL,
  offer_slug TEXT NOT NULL,
  offer_updated_at TIMESTAMPTZ NOT NULL,
  listing_snapshot_encrypted TEXT NOT NULL,
  listing_snapshot_hash CHAR(64) NOT NULL,
  commission_percent NUMERIC(7, 4) NOT NULL CHECK (commission_percent > 0 AND commission_percent <= 100),
  commission_max_amount NUMERIC(15, 2) NOT NULL CHECK (commission_max_amount > 0),
  pay_days INTEGER NOT NULL CHECK (pay_days IN (5, 15)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  opened_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  accepted_ip_encrypted TEXT,
  accepted_user_agent_encrypted TEXT,
  CHECK (
    (method = 'email' AND token_hash IS NOT NULL AND expires_at IS NOT NULL)
    OR (method = 'direct' AND token_hash IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_listing_mvo_confirmations_page_created
  ON listing_mvo_offer_confirmations (page_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_mvo_confirmations_page_accepted
  ON listing_mvo_offer_confirmations (page_id, accepted_at DESC)
  WHERE status = 'accepted';

CREATE INDEX IF NOT EXISTS idx_listing_mvo_confirmations_email_hash
  ON listing_mvo_offer_confirmations (recipient_email_hash);

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_mvo_confirmations_one_pending
  ON listing_mvo_offer_confirmations (page_id)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS listing_mvo_confirmation_events (
  id BIGSERIAL PRIMARY KEY,
  confirmation_id BIGINT NOT NULL REFERENCES listing_mvo_offer_confirmations(id) ON DELETE CASCADE,
  event_type VARCHAR(24) NOT NULL CHECK (
    event_type IN ('created', 'sent', 'opened', 'accepted', 'revoked', 'expired', 'send_failed')
  ),
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ip_encrypted TEXT,
  user_agent_encrypted TEXT,
  metadata_encrypted TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_listing_mvo_events_confirmation_created
  ON listing_mvo_confirmation_events (confirmation_id, created_at, id);

COMMENT ON TABLE listing_mvo_offer_confirmations IS
  'Неизменяемые снимки объявления и заполненной оферты, подтверждённые МВО.';

COMMENT ON TABLE listing_mvo_confirmation_events IS
  'Append-only журнал действий по подтверждению оферты МВО.';
