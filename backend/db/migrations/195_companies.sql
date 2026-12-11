-- Компании по ИНН и связь «профиль — ИНН» (ТЗ/в-работе/TZ_INN_PROFILE_CARDS.ru.md, п. 5).
-- Одна запись на ИНН, общая для всех профилей. Всё хранится зашифрованным (encrypt_text);
-- inn_hash — HMAC-SHA256 ИНН на ключе шифрования, чтобы найти запись без расшифровки таблицы.

CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  inn_hash CHAR(64) NOT NULL UNIQUE,
  inn_encrypted TEXT NOT NULL,
  auto_encrypted TEXT,
  manual_encrypted TEXT,
  dadata_at TIMESTAMPTZ,
  checko_at TIMESTAMPTZ,
  manual_updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  manual_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_companies (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, company_id)
);

CREATE INDEX IF NOT EXISTS idx_user_companies_company ON user_companies (company_id);
CREATE INDEX IF NOT EXISTS idx_user_companies_added_by ON user_companies (added_by, created_at);
