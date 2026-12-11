CREATE TABLE IF NOT EXISTS role_notification_capabilities (
  role_key TEXT PRIMARY KEY,
  notifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by INTEGER NULL
);

INSERT INTO role_notification_capabilities (role_key, notifications)
VALUES
  ('guest', '{}'::jsonb),
  ('user', '{}'::jsonb),
  ('readonly', '{}'::jsonb),
  ('editor', '{}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS chat_event_notifications (
  notification_key TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'telegram')),
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (notification_key, user_id, channel)
);
