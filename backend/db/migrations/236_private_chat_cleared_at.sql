-- UP Migration
-- «Удалить чат у себя» в личных сообщениях: сообщения до cleared_at скрыты только у этого участника.
ALTER TABLE conversation_participants
  ADD COLUMN IF NOT EXISTS cleared_at TIMESTAMP;

-- DOWN Migration
-- ALTER TABLE conversation_participants DROP COLUMN IF EXISTS cleared_at;
