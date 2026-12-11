-- UP Migration
-- Заявка «Написать продавцу» со страницы объявления — покупка без лизинга, только МВО (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 6.6).
ALTER TABLE leasing_applications DROP CONSTRAINT IF EXISTS leasing_applications_kind_check;
ALTER TABLE leasing_applications
  ADD CONSTRAINT leasing_applications_kind_check CHECK (kind IN ('leasing', 'leaseback', 'purchase'));

-- DOWN Migration
-- DELETE FROM leasing_applications WHERE kind = 'purchase';
-- ALTER TABLE leasing_applications DROP CONSTRAINT IF EXISTS leasing_applications_kind_check;
-- ALTER TABLE leasing_applications
--   ADD CONSTRAINT leasing_applications_kind_check CHECK (kind IN ('leasing', 'leaseback'));
