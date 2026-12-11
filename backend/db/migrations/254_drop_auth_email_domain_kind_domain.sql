-- Migration: 254_drop_auth_email_domain_kind_domain
-- Description: Удалить устаревшие kind=domain из auth_email_domain_rules (остаются только email/boss@)
-- Date: 2026-11-09
-- ТЗ: ТЗ/в-работе/TZ_EMAIL_INN_LOGIN_APPROVAL.ru.md §6 (вариант C)

DELETE FROM auth_email_domain_rules WHERE kind = 'domain';
