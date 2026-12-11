-- UP Migration
-- Первый этап «Банковских гарантий»: заявка клиента сохраняется редактору,
-- без карточек банков, автоматического подбора и вложений.

CREATE TABLE IF NOT EXISTS bank_guarantee_applications (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  basis TEXT NOT NULL CHECK (basis IN ('44fz', '223fz', '615pp', 'commercial')),
  guarantee_type TEXT NOT NULL CHECK (
    guarantee_type IN ('bid', 'performance', 'advance', 'warranty', 'payment')
  ),
  amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
  valid_from DATE NOT NULL,
  valid_to DATE NOT NULL,
  needed_by DATE NOT NULL,
  details_encrypted TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS bank_guarantee_applications_created_idx
  ON bank_guarantee_applications (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS bank_guarantee_applications_company_idx
  ON bank_guarantee_applications (client_company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS bank_guarantee_applications_kind_idx
  ON bank_guarantee_applications (basis, guarantee_type, created_at DESC);

-- Раздел обычно уже создан редактором справочника. На чистой базе добавляем его,
-- не меняя ручные настройки существующей строки.
INSERT INTO catalog_sections (slug, label_ru, label_en, sort_order, active, filter_keys)
VALUES ('bank-guarantees', 'Банковские гарантии', 'Bank guarantees', 60, TRUE, '{}')
ON CONFLICT (slug) DO NOTHING;

-- DOWN Migration
-- DROP TABLE IF EXISTS bank_guarantee_applications;
