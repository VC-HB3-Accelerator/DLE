-- Снимок комиссии и согласия с офертой на объявлении и карточке лизинга.
-- ТЗ/в-работе/TZ_COMMISSION_OFFER_FORM.ru.md

ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS commission_offer JSONB;

ALTER TABLE leasing_programs
  ADD COLUMN IF NOT EXISTS commission_offer JSONB;

COMMENT ON COLUMN admin_pages_simple.commission_offer IS
  'Снимок комиссии площадки и согласия с офертой. Публичному объявлению не отдаётся.';

COMMENT ON COLUMN leasing_programs.commission_offer IS
  'Снимок комиссии площадки и согласия с офертой. В публичный подбор не входит.';
