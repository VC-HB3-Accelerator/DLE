-- UP Migration
-- Лайки карточек лизинга (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 6.4, 8): один лайк пользователя на карточку,
-- удаляются вместе с карточкой. Лайки ленты (blog_reactions) не меняются.

CREATE TABLE IF NOT EXISTS leasing_program_likes (
  program_id INTEGER NOT NULL REFERENCES leasing_programs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (program_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_leasing_program_likes_user ON leasing_program_likes (user_id);

-- DOWN Migration
-- DROP TABLE IF EXISTS leasing_program_likes;
