-- UP Migration
-- Карточки менеджеров лизинговых компаний (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 4): leasing_programs
-- из программы на ~90 полей становится короткой карточкой. Таблица пустая — снятые поля удаляются сразу.
-- Пустой массив = «подходит любой»; NULL у числа / да-нет / варианта = «не указано», подбор по нему не отсекает.

DROP TABLE IF EXISTS leasing_program_rates;

ALTER TABLE leasing_programs
  DROP COLUMN IF EXISTS title,
  DROP COLUMN IF EXISTS valid_from,
  DROP COLUMN IF EXISTS valid_to,
  DROP COLUMN IF EXISTS manufacturer_program,
  DROP COLUMN IF EXISTS terms_actual_on,
  DROP COLUMN IF EXISTS manager_contact_encrypted,
  DROP COLUMN IF EXISTS agent_fee_pct,
  DROP COLUMN IF EXISTS agent_fee_terms,
  DROP COLUMN IF EXISTS leaseback_financing_base,
  DROP COLUMN IF EXISTS leaseback_min_ownership_months,
  DROP COLUMN IF EXISTS leaseback_no_encumbrance,
  DROP COLUMN IF EXISTS leaseback_valuation,
  DROP COLUMN IF EXISTS client_limit,
  DROP COLUMN IF EXISTS rate_from_pct,
  DROP COLUMN IF EXISTS rate_to_pct,
  DROP COLUMN IF EXISTS rate_basis,
  DROP COLUMN IF EXISTS rate_type,
  DROP COLUMN IF EXISTS rate_margin_pct,
  DROP COLUMN IF EXISTS rate_includes,
  DROP COLUMN IF EXISTS schedules,
  DROP COLUMN IF EXISTS seasonal_months,
  DROP COLUMN IF EXISTS seasonal_min_payment_pct,
  DROP COLUMN IF EXISTS payment_periods,
  DROP COLUMN IF EXISTS first_payment,
  DROP COLUMN IF EXISTS advance_offset,
  DROP COLUMN IF EXISTS advance_offset_n,
  DROP COLUMN IF EXISTS vat,
  DROP COLUMN IF EXISTS scoring,
  DROP COLUMN IF EXISTS fast_scoring_limit,
  DROP COLUMN IF EXISTS decision_days,
  DROP COLUMN IF EXISTS docs_package,
  DROP COLUMN IF EXISTS setup_fee_pct,
  DROP COLUMN IF EXISTS setup_fee_rub,
  DROP COLUMN IF EXISTS setup_fee_paid,
  DROP COLUMN IF EXISTS insurance,
  DROP COLUMN IF EXISTS insurance_rate_pct,
  DROP COLUMN IF EXISTS telematics_monthly_rub,
  DROP COLUMN IF EXISTS insurance_objects,
  DROP COLUMN IF EXISTS insurer_choice,
  DROP COLUMN IF EXISTS buyout_payment,
  DROP COLUMN IF EXISTS buyout_payment_pct,
  DROP COLUMN IF EXISTS early_from_month,
  DROP COLUMN IF EXISTS early_fee_pct,
  DROP COLUMN IF EXISTS early_recalc,
  DROP COLUMN IF EXISTS subsidies,
  DROP COLUMN IF EXISTS subsidy_mode,
  DROP COLUMN IF EXISTS subsidy_discount_pct,
  DROP COLUMN IF EXISTS subsidy_max_rub,
  DROP COLUMN IF EXISTS contract_terms,
  DROP COLUMN IF EXISTS notes,
  DROP COLUMN IF EXISTS availability,
  DROP COLUMN IF EXISTS subject_regions_strict,
  DROP COLUMN IF EXISTS max_age_at_end_years,
  DROP COLUMN IF EXISTS used_max_mileage_km,
  DROP COLUMN IF EXISTS used_max_engine_hours,
  DROP COLUMN IF EXISTS seller_mode,
  DROP COLUMN IF EXISTS affiliated_seller_allowed,
  DROP COLUMN IF EXISTS countries,
  DROP COLUMN IF EXISTS direct_import,
  DROP COLUMN IF EXISTS telematics,
  DROP COLUMN IF EXISTS client_opf,
  DROP COLUMN IF EXISTS client_regions,
  DROP COLUMN IF EXISTS repeat_clients_only,
  DROP COLUMN IF EXISTS client_tax_regimes,
  DROP COLUMN IF EXISTS revenue_min,
  DROP COLUMN IF EXISTS only_okved_sections,
  DROP COLUMN IF EXISTS excluded_okved_sections,
  DROP COLUMN IF EXISTS priority;

ALTER TABLE leasing_programs RENAME COLUMN subject_regions TO regions;

ALTER TABLE leasing_programs
  -- территория: регионы работы и города внутри них («Регион · Город»); городов региона нет — весь регион
  ADD COLUMN IF NOT EXISTS cities TEXT[] NOT NULL DEFAULT '{}',
  -- ИНН продавцов / дилеров: не фильтр, пометка «Особые условия» в подборе
  ADD COLUMN IF NOT EXISTS supplier_inns TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(supplier_inns) <= 50),
  ADD COLUMN IF NOT EXISTS media_id INTEGER REFERENCES content_media(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rate_fixed BOOLEAN,
  ADD COLUMN IF NOT EXISTS express_decision BOOLEAN,
  ADD COLUMN IF NOT EXISTS seasonal_schedule BOOLEAN,
  ADD COLUMN IF NOT EXISTS quarterly_payments BOOLEAN,
  -- подтверждение раз в 30 дней: старше — карточка не в подборе
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ,
  -- одобрение редактором; правка снимает одобрение до новой проверки
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reject_reason TEXT CHECK (char_length(reject_reason) <= 1000),
  ADD COLUMN IF NOT EXISTS disabled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE leasing_programs DROP CONSTRAINT IF EXISTS leasing_programs_status_check;
ALTER TABLE leasing_programs ADD CONSTRAINT leasing_programs_status_check
  CHECK (status IN ('pending', 'active', 'rejected', 'disabled'));

ALTER TABLE leasing_programs DROP CONSTRAINT IF EXISTS leasing_programs_leaseback_check;
ALTER TABLE leasing_programs ADD CONSTRAINT leasing_programs_leaseback_check
  CHECK ('leaseback' = ANY(kinds) OR leaseback_financing_pct IS NULL);

DROP INDEX IF EXISTS idx_leasing_programs_status;
CREATE INDEX IF NOT EXISTS idx_leasing_programs_match ON leasing_programs (status, confirmed_at);
CREATE INDEX IF NOT EXISTS idx_leasing_programs_review ON leasing_programs (status, submitted_at) WHERE status = 'pending';

-- DOWN Migration
-- Снятые колонки и сетка ставок не восстанавливаются: таблица была пустой.
