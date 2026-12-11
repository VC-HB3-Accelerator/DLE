-- Migration: 259_message_email_notifications
-- Description: Уведомление на основную почту о новом входящем (без текста), не чаще раза в 15 минут на беседу
-- Date: 2026-11-13
-- ТЗ: ТЗ/в-работе/TZ_CONTACTS_ACCESS_AND_MESSAGING.ru.md §4.1

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS notify_messages_email BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS message_email_notifications (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

-- DROP TABLE IF EXISTS message_email_notifications;
-- ALTER TABLE users DROP COLUMN IF EXISTS notify_messages_email;
