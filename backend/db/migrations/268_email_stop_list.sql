-- Стоп-лист email: адреса, вернувшие отказ «ящика нет» или «спам».
-- Такой адрес не бывает основным, на него не отправляются рассылки,
-- парсер не ставит ему «Почта принимает».
-- email_encrypted = encrypt_text(lower(email)) — сравнивается напрямую с user_identities.provider_id_encrypted.

CREATE TABLE IF NOT EXISTS email_stop_list (
  id SERIAL PRIMARY KEY,
  email_encrypted TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL CHECK (reason IN ('hard_bounce', 'spam_bounce', 'manual')),
  diagnostic TEXT,
  campaign_id INTEGER REFERENCES broadcast_campaigns(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS email_stop_list_reason_idx
  ON email_stop_list (reason, created_at);
