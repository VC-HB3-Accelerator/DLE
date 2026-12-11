-- UP Migration
-- Поисковый индекс контактов: HMAC-токены (exact + n-gram), без decrypt-scan на LIKE.

CREATE TABLE IF NOT EXISTS contact_search_tokens (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token BYTEA NOT NULL,
  PRIMARY KEY (user_id, token)
);

CREATE INDEX IF NOT EXISTS idx_contact_search_tokens_token
  ON contact_search_tokens (token);

COMMENT ON TABLE contact_search_tokens IS
  'Blind-index токены для поиска контактов (HMAC от нормализованных email/phone/имён/n-gram).';

-- DOWN Migration
-- DROP INDEX IF EXISTS idx_contact_search_tokens_token;
-- DROP TABLE IF EXISTS contact_search_tokens;
