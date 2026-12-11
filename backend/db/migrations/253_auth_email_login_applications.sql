-- Migration: 253_auth_email_login_applications
-- Description: Заявки на email-вход (уведомление + manual_review) и учёт ИНН по email до OTP
-- Date: 2026-11-09
-- ТЗ: ТЗ/новые/TZ_EMAIL_INN_LOGIN_APPROVAL.ru.md

CREATE TABLE IF NOT EXISTS auth_email_login_applications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  inn TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('new', 'seen', 'manual_review', 'approved', 'rejected')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seen_at TIMESTAMPTZ,
  seen_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_email_login_apps_email_open_uq
  ON auth_email_login_applications (email)
  WHERE status IN ('new', 'manual_review');

CREATE INDEX IF NOT EXISTS auth_email_login_apps_status_created_idx
  ON auth_email_login_applications (status, created_at DESC);

-- Лимит «новых ИНН / сутки» до OTP — по email (ТЗ §2.3 / §11.8)
CREATE TABLE IF NOT EXISTS auth_email_inn_daily_usage (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  inn_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_email_inn_daily_email_created_idx
  ON auth_email_inn_daily_usage (email, created_at DESC);

COMMENT ON TABLE auth_email_login_applications IS 'Заявки email-входа: new/seen — уведомление; manual_review — калитка при недоступном реестре';
COMMENT ON TABLE auth_email_inn_daily_usage IS 'Учёт новых ИНН по email до первого входа (лимит 3/сутки)';
