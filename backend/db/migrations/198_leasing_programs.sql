-- UP Migration
-- Программы лизинга и возвратного лизинга — одна таблица для всех лизингодателей, одна форма
-- (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 5.3). Заменяет «Таблицы» «Лизинг: программы / сетка ставок /
-- настройки / заявки». Перенос 239 старых строк — отдельно.
-- Пустой массив у программы = «подходит любой»; NULL у числа / да-нет / варианта = «нет данных».
-- Значения предмета (состояние, типы, бренды, наличие, регионы) — как в справочнике каталога (page_catalog_attrs.attr_value).

-- Справочник лизингодателей всего рынка (вопрос анкеты «В каких лизинговых компаниях были сделки?»).
CREATE TABLE IF NOT EXISTS leasing_lenders (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leasing_programs (
  id SERIAL PRIMARY KEY,

  -- Блок 1. Кто предлагает
  company_id INTEGER NOT NULL REFERENCES leasing_lenders(company_id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  valid_from DATE,
  valid_to DATE,
  manufacturer_program BOOLEAN,
  terms_actual_on DATE NOT NULL DEFAULT CURRENT_DATE,
  -- только редактору B2-B4, клиенту не отдаётся
  manager_contact_encrypted TEXT,
  agent_fee_pct NUMERIC(5,2) CHECK (agent_fee_pct BETWEEN 0 AND 100),
  agent_fee_terms TEXT CHECK (char_length(agent_fee_terms) <= 2000),

  -- Блок 2. Условия: вид
  kinds TEXT[] NOT NULL
    CHECK (cardinality(kinds) > 0 AND kinds <@ ARRAY['leasing', 'leaseback']),
  leaseback_financing_pct NUMERIC(5,2) CHECK (leaseback_financing_pct BETWEEN 0 AND 100),
  leaseback_financing_base TEXT CHECK (leaseback_financing_base IN ('valuation', 'book')),
  leaseback_min_ownership_months SMALLINT CHECK (leaseback_min_ownership_months >= 0),
  leaseback_no_encumbrance BOOLEAN,
  leaseback_valuation TEXT CHECK (leaseback_valuation IN ('independent', 'lender', 'book')),

  -- деньги: сумма — стоимость предмета с НДС
  amount_min NUMERIC(15,2) CHECK (amount_min >= 0),
  amount_max NUMERIC(15,2) CHECK (amount_max >= 0),
  client_limit NUMERIC(15,2) CHECK (client_limit >= 0),
  advance_min_pct NUMERIC(5,2) CHECK (advance_min_pct BETWEEN 0 AND 100),
  advance_max_pct NUMERIC(5,2) CHECK (advance_max_pct BETWEEN 0 AND 100),
  term_min_months SMALLINT CHECK (term_min_months > 0),
  term_max_months SMALLINT CHECK (term_max_months > 0),
  rate_from_pct NUMERIC(6,2) CHECK (rate_from_pct BETWEEN 0 AND 100),
  rate_to_pct NUMERIC(6,2) CHECK (rate_to_pct BETWEEN 0 AND 100),
  rate_basis TEXT CHECK (rate_basis IN ('markup', 'effective')),
  rate_type TEXT CHECK (rate_type IN ('fixed', 'floating')),
  rate_margin_pct NUMERIC(6,2) CHECK (rate_margin_pct BETWEEN 0 AND 100),
  rate_includes TEXT[] NOT NULL DEFAULT '{}'
    CHECK (rate_includes <@ ARRAY['insurance', 'setup_fee', 'registration', 'telematics']),
  schedules TEXT[] NOT NULL DEFAULT '{}'
    CHECK (schedules <@ ARRAY['annuity', 'differentiated', 'seasonal', 'individual']),
  seasonal_months SMALLINT[] NOT NULL DEFAULT '{}'
    CHECK (seasonal_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::SMALLINT[]),
  seasonal_min_payment_pct NUMERIC(5,2) CHECK (seasonal_min_payment_pct BETWEEN 0 AND 100),
  payment_periods TEXT[] NOT NULL DEFAULT '{}' CHECK (payment_periods <@ ARRAY['monthly', 'quarterly']),
  first_payment TEXT CHECK (first_payment IN ('on_transfer', 'after_month')),
  advance_offset TEXT CHECK (advance_offset IN ('even', 'first_n', 'last')),
  advance_offset_n SMALLINT CHECK (advance_offset_n > 0),
  vat TEXT[] NOT NULL DEFAULT '{}' CHECK (vat <@ ARRAY['with_vat', 'without_vat']),

  -- решение и документы
  scoring TEXT[] NOT NULL DEFAULT '{}' CHECK (scoring <@ ARRAY['fast', 'full']),
  fast_scoring_limit NUMERIC(15,2) CHECK (fast_scoring_limit >= 0),
  decision_days SMALLINT CHECK (decision_days >= 0),
  docs_package TEXT CHECK (docs_package IN ('short', 'full')),
  online_signing BOOLEAN,

  -- платежи сверх графика
  setup_fee_pct NUMERIC(5,2) CHECK (setup_fee_pct BETWEEN 0 AND 100),
  setup_fee_rub NUMERIC(15,2) CHECK (setup_fee_rub >= 0),
  setup_fee_paid TEXT CHECK (setup_fee_paid IN ('with_advance', 'in_payments')),
  insurance TEXT CHECK (insurance IN ('in_payment', 'separate', 'none')),
  insurance_rate_pct NUMERIC(5,2) CHECK (insurance_rate_pct BETWEEN 0 AND 100),
  telematics_monthly_rub NUMERIC(12,2) CHECK (telematics_monthly_rub >= 0),
  insurance_objects TEXT[] NOT NULL DEFAULT '{}'
    CHECK (insurance_objects <@ ARRAY['casco', 'property', 'osago']),
  insurer_choice TEXT CHECK (insurer_choice IN ('lender', 'accredited', 'any')),
  buyout_payment NUMERIC(15,2) CHECK (buyout_payment >= 0),
  buyout_payment_pct NUMERIC(5,2) CHECK (buyout_payment_pct BETWEEN 0 AND 100),

  -- досрочное погашение
  early_full BOOLEAN,
  early_partial BOOLEAN,
  early_from_month SMALLINT CHECK (early_from_month >= 0),
  early_fee_pct NUMERIC(5,2) CHECK (early_fee_pct BETWEEN 0 AND 100),
  early_recalc TEXT CHECK (early_recalc IN ('yes', 'no', 'contract')),

  -- господдержка
  subsidies TEXT[] NOT NULL DEFAULT '{}'
    CHECK (subsidies <@ ARRAY['domrf', 'minpromtorg', 'frp', 'regional']),
  subsidy_mode TEXT CHECK (subsidy_mode IN ('advance_discount', 'rate_reduction', 'compensation')),
  -- скидка на аванс — % стоимости; снижение ставки — п.п.; компенсация — % стоимости
  subsidy_discount_pct NUMERIC(5,2) CHECK (subsidy_discount_pct BETWEEN 0 AND 100),
  subsidy_max_rub NUMERIC(15,2) CHECK (subsidy_max_rub >= 0),

  -- условия договора (поля 26–41 п. 5.3.3): пени, штраф, изъятие, сальдо, каникулы, день платежа,
  -- изменение графика, выкуп на физлицо, перенайм, баланс, амортизация, регистрация, налоги, валюта
  contract_terms JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(contract_terms) = 'object'),
  notes TEXT CHECK (char_length(notes) <= 2000),

  -- Блок 3. Предмет и продавец
  section_ids UUID[] NOT NULL CHECK (cardinality(section_ids) > 0),
  conditions TEXT[] NOT NULL DEFAULT '{}',
  types TEXT[] NOT NULL DEFAULT '{}',
  brands TEXT[] NOT NULL DEFAULT '{}',
  availability TEXT[] NOT NULL DEFAULT '{}',
  subject_regions TEXT[] NOT NULL DEFAULT '{}',
  subject_regions_strict BOOLEAN NOT NULL DEFAULT FALSE,
  used_max_age_years SMALLINT CHECK (used_max_age_years >= 0),
  max_age_at_end_years SMALLINT CHECK (max_age_at_end_years >= 0),
  used_max_mileage_km INTEGER CHECK (used_max_mileage_km >= 0),
  used_max_engine_hours INTEGER CHECK (used_max_engine_hours >= 0),
  seller_mode TEXT CHECK (seller_mode IN ('any', 'partners')),
  affiliated_seller_allowed BOOLEAN,
  countries TEXT[] NOT NULL DEFAULT '{}'
    CHECK (countries <@ ARRAY['ru', 'cn', 'by', 'jp', 'kr', 'eu', 'us', 'other']),
  parallel_import_allowed BOOLEAN,
  direct_import BOOLEAN,
  telematics TEXT CHECK (telematics IN ('required', 'conditional', 'none')),

  -- Блок 4. Требования к клиенту
  client_opf TEXT[] NOT NULL DEFAULT '{}'
    CHECK (client_opf <@ ARRAY['ip', 'ooo', 'ao', 'municipal', 'other']),
  client_regions TEXT[] NOT NULL DEFAULT '{}',
  business_age_min_months SMALLINT CHECK (business_age_min_months >= 0),
  overdue_allowed BOOLEAN,
  seizures_allowed BOOLEAN,
  repeat_clients_only BOOLEAN,
  client_tax_regimes TEXT[] NOT NULL DEFAULT '{}'
    CHECK (client_tax_regimes <@ ARRAY['osn', 'usn', 'psn', 'eshn', 'ausn']),
  revenue_min NUMERIC(15,2) CHECK (revenue_min >= 0),
  loss_allowed BOOLEAN,
  only_okved_sections TEXT[] NOT NULL DEFAULT '{}'
    CHECK (only_okved_sections <@ ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U']),
  excluded_okved_sections TEXT[] NOT NULL DEFAULT '{}'
    CHECK (excluded_okved_sections <@ ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U']),
  guarantee TEXT CHECK (guarantee IN ('required', 'conditional', 'none')),
  collateral TEXT CHECK (collateral IN ('required', 'conditional', 'none')),

  -- Служебные (в форме не показываются)
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  priority INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CHECK (amount_min IS NULL OR amount_max IS NULL OR amount_min <= amount_max),
  CHECK (advance_min_pct IS NULL OR advance_max_pct IS NULL OR advance_min_pct <= advance_max_pct),
  CHECK (term_min_months IS NULL OR term_max_months IS NULL OR term_min_months <= term_max_months),
  CHECK (rate_from_pct IS NULL OR rate_to_pct IS NULL OR rate_from_pct <= rate_to_pct),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
  CHECK (setup_fee_pct IS NULL OR setup_fee_rub IS NULL),
  CHECK (buyout_payment IS NULL OR buyout_payment_pct IS NULL),
  CHECK (advance_offset_n IS NULL OR advance_offset = 'first_n'),
  CHECK ('seasonal' = ANY(schedules) OR (cardinality(seasonal_months) = 0 AND seasonal_min_payment_pct IS NULL)),
  CHECK ('leaseback' = ANY(kinds) OR (
    leaseback_financing_pct IS NULL AND leaseback_financing_base IS NULL AND leaseback_min_ownership_months IS NULL
    AND leaseback_no_encumbrance IS NULL AND leaseback_valuation IS NULL
  ))
);

CREATE INDEX IF NOT EXISTS idx_leasing_programs_company ON leasing_programs (company_id);
CREATE INDEX IF NOT EXISTS idx_leasing_programs_status ON leasing_programs (status, priority DESC);
CREATE INDEX IF NOT EXISTS idx_leasing_programs_sections ON leasing_programs USING GIN (section_ids);
CREATE INDEX IF NOT EXISTS idx_leasing_programs_created_by ON leasing_programs (created_by, created_at);

-- Сетка ставок программы (поле 70): ячейки «стоимость × состояние × аванс × срок → ставка»;
-- ставка в единицах rate_basis программы; пустое измерение — любое.
CREATE TABLE IF NOT EXISTS leasing_program_rates (
  id SERIAL PRIMARY KEY,
  program_id INTEGER NOT NULL REFERENCES leasing_programs(id) ON DELETE CASCADE,
  amount_min NUMERIC(15,2) CHECK (amount_min >= 0),
  amount_max NUMERIC(15,2) CHECK (amount_max >= 0),
  condition TEXT,
  advance_min_pct NUMERIC(5,2) CHECK (advance_min_pct BETWEEN 0 AND 100),
  advance_max_pct NUMERIC(5,2) CHECK (advance_max_pct BETWEEN 0 AND 100),
  term_min_months SMALLINT CHECK (term_min_months > 0),
  term_max_months SMALLINT CHECK (term_max_months > 0),
  rate_pct NUMERIC(6,2) NOT NULL CHECK (rate_pct BETWEEN 0 AND 100),
  CHECK (amount_min IS NULL OR amount_max IS NULL OR amount_min <= amount_max),
  CHECK (advance_min_pct IS NULL OR advance_max_pct IS NULL OR advance_min_pct <= advance_max_pct),
  CHECK (term_min_months IS NULL OR term_max_months IS NULL OR term_min_months <= term_max_months)
);

CREATE INDEX IF NOT EXISTS idx_leasing_program_rates_program ON leasing_program_rates (program_id);

-- Настройки подбора: рыночный диапазон ставки ползунка, ключевая ставка ЦБ.
CREATE TABLE IF NOT EXISTS leasing_settings (
  key TEXT PRIMARY KEY,
  value NUMERIC(8,2),
  label TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO leasing_settings (key, value, label) VALUES
  ('rate_min', 12, 'Ставка: минимум ползунка, % годовых'),
  ('rate_max', 35, 'Ставка: максимум ползунка, % годовых'),
  ('key_rate', NULL, 'Ключевая ставка ЦБ, % (для плавающих ставок)')
ON CONFLICT (key) DO NOTHING;

-- Заявки клиентов («Написать» / «Позвонить»). Контакт, анкета и комментарий — персональные данные, шифруются.
CREATE TABLE IF NOT EXISTS leasing_applications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  program_id INTEGER REFERENCES leasing_programs(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('leasing', 'leaseback')),
  action TEXT NOT NULL CHECK (action IN ('write', 'call')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_work', 'closed')),
  client_company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  contact_encrypted TEXT,
  answers_encrypted TEXT,
  comment_encrypted TEXT,
  calc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leasing_applications_status ON leasing_applications (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leasing_applications_user ON leasing_applications (user_id, created_at DESC);

-- DOWN Migration
-- DROP TABLE IF EXISTS leasing_applications;
-- DROP TABLE IF EXISTS leasing_settings;
-- DROP TABLE IF EXISTS leasing_program_rates;
-- DROP TABLE IF EXISTS leasing_programs;
-- DROP TABLE IF EXISTS leasing_lenders;
