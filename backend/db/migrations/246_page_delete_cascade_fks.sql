-- Migration: 246_page_delete_cascade_fks
-- Description: FK ON DELETE CASCADE для page_id без каскада; сироты подчистить.
-- ТЗ: ТЗ/в-работе/TZ_PAGE_DELETE_CASCADE.ru.md
-- Date: 2026-11-01

-- Таблицы подписок блога: в проде их создаёт ensureSchema() (blogSubscriptionService.js).
-- На чистой БД эта миграция создаёт их сама, чтобы FK ниже было на что повесить.
-- IF NOT EXISTS: на существующих БД ничего не меняет.
CREATE TABLE IF NOT EXISTS blog_subscriptions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  filters_hash TEXT NOT NULL,
  privacy_consent BOOLEAN NOT NULL DEFAULT TRUE,
  privacy_consent_at TIMESTAMPTZ,
  privacy_consent_url TEXT,
  source_page_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, filters_hash)
);

CREATE TABLE IF NOT EXISTS blog_subscription_sends (
  id SERIAL PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES blog_subscriptions(id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL,
  email_status TEXT,
  chat_status TEXT,
  telegram_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (subscription_id, page_id)
);

-- Сироты job items
DELETE FROM listing_draft_publish_job_items j
WHERE NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = j.page_id);

-- Сироты blog_*
DELETE FROM blog_comments c
WHERE NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = c.page_id);

DELETE FROM blog_reactions r
WHERE NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = r.page_id);

DELETE FROM blog_pinned_pages b
WHERE NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = b.page_id);

DELETE FROM blog_subscription_sends s
WHERE NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = s.page_id);

-- Media: отвязать page_id от несуществующих страниц (файлы не трогаем)
UPDATE content_media cm
SET page_id = NULL
WHERE page_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM admin_pages_simple p WHERE p.id = cm.page_id);

-- FK helpers
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'blog_comments_page_id_fkey'
  ) THEN
    ALTER TABLE blog_comments
      ADD CONSTRAINT blog_comments_page_id_fkey
      FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'blog_reactions_page_id_fkey'
  ) THEN
    ALTER TABLE blog_reactions
      ADD CONSTRAINT blog_reactions_page_id_fkey
      FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'blog_pinned_pages_page_id_fkey'
  ) THEN
    ALTER TABLE blog_pinned_pages
      ADD CONSTRAINT blog_pinned_pages_page_id_fkey
      FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'blog_subscription_sends_page_id_fkey'
  ) THEN
    ALTER TABLE blog_subscription_sends
      ADD CONSTRAINT blog_subscription_sends_page_id_fkey
      FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'listing_draft_publish_job_items_page_id_fkey'
  ) THEN
    ALTER TABLE listing_draft_publish_job_items
      ADD CONSTRAINT listing_draft_publish_job_items_page_id_fkey
      FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE;
  END IF;

  -- content_media: NOT VALID → VALIDATE (меньше блокировок на большом объёме)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'content_media_page_id_fkey'
  ) THEN
    ALTER TABLE content_media DROP CONSTRAINT content_media_page_id_fkey;
  END IF;

  ALTER TABLE content_media
    ADD CONSTRAINT content_media_page_id_fkey
    FOREIGN KEY (page_id) REFERENCES admin_pages_simple(id) ON DELETE CASCADE
    NOT VALID;
  -- VALIDATE CONSTRAINT content_media_page_id_fkey — отдельно в off-peak (скан ~8M строк)
END $$;

COMMENT ON CONSTRAINT blog_comments_page_id_fkey ON blog_comments IS
  '246: cascade при удалении страницы';
COMMENT ON CONSTRAINT content_media_page_id_fkey ON content_media IS
  '246: cascade строк media; файлы снимает pageDeleteService до DELETE page';

-- DOWN (ручной откат):
-- ALTER TABLE blog_comments DROP CONSTRAINT IF EXISTS blog_comments_page_id_fkey;
-- ALTER TABLE blog_reactions DROP CONSTRAINT IF EXISTS blog_reactions_page_id_fkey;
-- ALTER TABLE blog_pinned_pages DROP CONSTRAINT IF EXISTS blog_pinned_pages_page_id_fkey;
-- ALTER TABLE blog_subscription_sends DROP CONSTRAINT IF EXISTS blog_subscription_sends_page_id_fkey;
-- ALTER TABLE listing_draft_publish_job_items DROP CONSTRAINT IF EXISTS listing_draft_publish_job_items_page_id_fkey;
-- ALTER TABLE content_media DROP CONSTRAINT IF EXISTS content_media_page_id_fkey;
