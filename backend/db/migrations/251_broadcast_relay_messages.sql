-- Migration: 251_broadcast_relay_messages
-- Description: Якоря исходящих писем/TG рассылки для ответов (In-Reply-To / reply_to)
-- TZ: ТЗ/новые/TZ_BROADCAST_CHAT_MIRROR_AND_REPLY.ru.md
-- Date: 2026-11-05

CREATE TABLE IF NOT EXISTS broadcast_relay_messages (
  id SERIAL PRIMARY KEY,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('email', 'telegram')),
  external_id TEXT NOT NULL,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  campaign_id INTEGER REFERENCES broadcast_campaigns(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (channel, external_id)
);

CREATE INDEX IF NOT EXISTS idx_broadcast_relay_messages_conversation
  ON broadcast_relay_messages (conversation_id);

CREATE INDEX IF NOT EXISTS idx_broadcast_relay_messages_campaign
  ON broadcast_relay_messages (campaign_id);

COMMENT ON TABLE broadcast_relay_messages IS 'Исходящие email/TG рассылки: external_id → беседа для ответа без входа';
