-- UP Migration
-- Ключ публикации новостей: хеш токена редактора, сам секрет в базе не хранится.

CREATE TABLE IF NOT EXISTS site_publish_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_mask TEXT NOT NULL,
  created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMP WITHOUT TIME ZONE,
  last_used_at TIMESTAMP WITHOUT TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_site_publish_tokens_user_active
  ON site_publish_tokens (user_id)
  WHERE revoked_at IS NULL;

UPDATE role_screen_capabilities
SET screens = screens || jsonb_build_object('/settings/security/integrations/publish', true),
    updated_at = NOW()
WHERE role_key = 'editor';

-- DOWN Migration
-- DROP TABLE IF EXISTS site_publish_tokens;
