-- Migration: 265_inbound_calls_source_url
-- Description: URL источника входящего звонка для быстрого открытия карточки сотрудником
-- Date: 2026-11-19

ALTER TABLE inbound_calls
  ADD COLUMN IF NOT EXISTS source_url TEXT;
