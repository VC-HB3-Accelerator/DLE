-- UP Migration
-- Ответы из почты и Telegram без входа (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 7.1): отправленное письмо / сообщение бота → беседа.
-- external_id: почта — Message-ID письма, Telegram — «<chat_id>:<message_id>». recipient_id — кому ушло (только он может ответить),
-- sender_id — от кого (ему уйдёт ответ).
CREATE TABLE IF NOT EXISTS leasing_relay_messages (
  id SERIAL PRIMARY KEY,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('email', 'telegram')),
  external_id TEXT NOT NULL,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  application_id INTEGER REFERENCES leasing_applications(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (channel, external_id)
);

CREATE INDEX IF NOT EXISTS idx_leasing_relay_messages_conversation ON leasing_relay_messages (conversation_id);

-- DOWN Migration
-- DROP TABLE IF EXISTS leasing_relay_messages;
