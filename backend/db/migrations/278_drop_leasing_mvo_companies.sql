-- Migration: 278_drop_leasing_mvo_companies
-- Description: Полное удаление лизинга, банковских гарантий, оферты МВО, INN-профиля компаний,
--              заявок на вход по email, кэша/обновления реестра и интеграций DaData/Checko.
--              Без бэкапа (решение владельца). Без CASCADE: порядок — зависимые таблицы, колонки, companies.
-- Date: 2026-12-11

-- 1. Лизинг: заявки, сообщения, программы, ставки, лизингодатели, настройки
DROP TABLE IF EXISTS leasing_relay_messages;
DROP TABLE IF EXISTS leasing_application_recipients;
DROP TABLE IF EXISTS leasing_program_likes;
DROP TABLE IF EXISTS leasing_program_rates;
DROP TABLE IF EXISTS leasing_applications;
DROP TABLE IF EXISTS leasing_programs;
DROP TABLE IF EXISTS leasing_lenders;
DROP TABLE IF EXISTS leasing_settings;

-- 2. Банковские гарантии
DROP TABLE IF EXISTS bank_guarantee_applications;

-- 3. Коммерческая недвижимость (паспорт объекта)
DROP TABLE IF EXISTS listing_commercial_realty;

-- 4. Оферта МВО: подтверждения и события
DROP TABLE IF EXISTS listing_mvo_confirmation_events;
DROP TABLE IF EXISTS listing_mvo_offer_confirmations;

-- 5. Заявки на вход по email с ИНН, дневной лимит ИНН
DROP TABLE IF EXISTS auth_email_login_applications;
DROP TABLE IF EXISTS auth_email_inn_daily_usage;

-- 6. Реестр компаний (DaData/Checko): кэш и задания обновления
DROP TABLE IF EXISTS company_registry_refresh_jobs;
DROP TABLE IF EXISTS company_registry_lookup_cache;

-- 7. Колонки, ссылающиеся на компании и лизинг
ALTER TABLE admin_pages_simple
  DROP COLUMN IF EXISTS company_id,
  DROP COLUMN IF EXISTS commission_offer,
  DROP COLUMN IF EXISTS leasing_enabled;
ALTER TABLE store_products
  DROP COLUMN IF EXISTS company_id;
ALTER TABLE user_rows
  DROP COLUMN IF EXISTS company_id;

-- 8. Компании (INN-профиль)
DROP TABLE IF EXISTS user_companies;
DROP TABLE IF EXISTS companies;

-- 9. Интеграции DaData и Checko (ключи в api_integrations)
DELETE FROM api_integrations WHERE code IN ('dadata', 'checko');

-- 10. Реестровые настройки парсера контактов (DaData/Checko)
ALTER TABLE contact_site_parser_settings
  DROP COLUMN IF EXISTS registry_provider_code,
  DROP COLUMN IF EXISTS registry_fallback_codes;
ALTER TABLE contact_parse_runs
  DROP COLUMN IF EXISTS registry_provider,
  DROP COLUMN IF EXISTS registry_fallback;

-- 11. Страница оферты МВО (runtime-шаблон из миграции 228)
DELETE FROM admin_pages_simple WHERE slug = 'oferta-na-uslugi-b2-b4';

-- 12. Посадочные лизинга: оставляем только shape 'buy'
DELETE FROM feed_landing_keys WHERE shape <> 'buy';
ALTER TABLE feed_landing_keys DROP CONSTRAINT IF EXISTS feed_landing_keys_shape_check;
ALTER TABLE feed_landing_keys ADD CONSTRAINT feed_landing_keys_shape_check CHECK (shape IN ('buy'));

-- 13. Ссылки контактов на карточки лизинга (карточек больше нет)
UPDATE contact_inbound_links
   SET first_card_type = NULL, first_card_id = NULL
 WHERE first_card_type = 'leasing_card';
