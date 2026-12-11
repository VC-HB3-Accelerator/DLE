-- Migration: 279_drop_auth_email_registration_policy
-- Description: Удалить политику регистрации по доменам (require_listed_domain).
--              Таблица создавалась кодом (accessResolverService.ensureTables), миграции на неё не было.
--              Таблицу auth_email_domain_rules НЕ трогаем: в ней роли kind=email и boss@.
-- Date: 2026-12-11

DROP TABLE IF EXISTS auth_email_registration_policy;
