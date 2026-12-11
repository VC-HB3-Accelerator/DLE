-- Migration: 250_broadcast_email_click_tracking
-- Description: Клики по ссылкам в email-рассылке (redirect tracking)
-- Date: 2026-11-04

ALTER TABLE broadcast_email_tracking
  ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS first_clicked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_clicked_at TIMESTAMPTZ;

COMMENT ON COLUMN broadcast_email_tracking.click_count IS 'Число кликов по tracked-ссылкам письма';
COMMENT ON COLUMN broadcast_email_tracking.first_clicked_at IS 'Первый клик по ссылке в письме';
COMMENT ON COLUMN broadcast_email_tracking.last_clicked_at IS 'Последний клик по ссылке в письме';
