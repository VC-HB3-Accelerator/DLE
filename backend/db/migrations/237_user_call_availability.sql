-- UP Migration
-- Личная доступность для записи на звонок (TZ_CALL_SYSTEM): часы/дни/длина слота на пользователя.
-- Система voice_call_settings — fallback, если строки нет.
CREATE TABLE IF NOT EXISTS user_call_availability (
  user_id INTEGER NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  booking_slot_minutes INTEGER NOT NULL DEFAULT 30,
  booking_hours_json JSONB NOT NULL DEFAULT '{"startHour":9,"endHour":18,"timeZone":"Europe/Moscow","weekdays":[1,2,3,4,5]}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE user_call_availability IS 'Личные окна записи на звонок; приоритет над системными voice_call_settings';

-- DOWN Migration
-- DROP TABLE IF EXISTS user_call_availability;
