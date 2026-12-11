-- UP Migration
-- «Удалить у себя»: скрытие сообщения только для текущего пользователя

CREATE TABLE IF NOT EXISTS message_user_hides (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_message_user_hides_message
  ON message_user_hides (message_id);

-- DOWN Migration
-- DROP INDEX IF EXISTS idx_message_user_hides_message;
-- DROP TABLE IF EXISTS message_user_hides;
