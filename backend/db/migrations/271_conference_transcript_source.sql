-- Copyright (c) 2024-2026 Тарабанов Александр Викторович
-- Источник строки транскрипта: 'chat' — набрано в чате конференции (счётчик непрочитанных), NULL — голос/агент/перевод

ALTER TABLE conference_transcript_items
  ADD COLUMN IF NOT EXISTS source VARCHAR(16);
