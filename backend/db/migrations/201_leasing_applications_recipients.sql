-- UP Migration
-- Заявки блока «Лизинг» (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 7): объявление, адресаты-менеджеры и их беседы.
-- answers_encrypted — условия клиента (JSON), comment_encrypted — комментарий; program_id / action не используются.
ALTER TABLE leasing_applications
  ADD COLUMN IF NOT EXISTS page_id INTEGER REFERENCES admin_pages_simple(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leasing_applications_created ON leasing_applications (created_at DESC);

-- Один адресат — один менеджер заявки; беседа — личная беседа клиента с менеджером (conversation_type = 'private')
CREATE TABLE IF NOT EXISTS leasing_application_recipients (
  application_id INTEGER NOT NULL REFERENCES leasing_applications(id) ON DELETE CASCADE,
  manager_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id INTEGER REFERENCES leasing_programs(id) ON DELETE SET NULL,
  manager_company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (application_id, manager_id)
);

CREATE INDEX IF NOT EXISTS idx_leasing_app_recipients_manager ON leasing_application_recipients (manager_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leasing_app_recipients_conversation ON leasing_application_recipients (conversation_id);

-- Одноразовая ссылка «Войти и открыть беседу» из письма / Telegram (п. 7.1); в БД — только хэш
CREATE TABLE IF NOT EXISTS login_links (
  id SERIAL PRIMARY KEY,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_path TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_links_expires ON login_links (expires_at);

-- DOWN Migration
-- DROP TABLE IF EXISTS login_links;
-- DROP TABLE IF EXISTS leasing_application_recipients;
-- ALTER TABLE leasing_applications DROP COLUMN IF EXISTS page_id;
