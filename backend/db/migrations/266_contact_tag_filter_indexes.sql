-- Индексы под фильтры контактов по тегам: include/exclude и массовый выбор по фильтру.

CREATE INDEX IF NOT EXISTS idx_user_tag_links_tag_user
  ON user_tag_links (tag_id, user_id);

CREATE INDEX IF NOT EXISTS idx_contact_viewer_tag_links_viewer_tag_contact
  ON contact_viewer_tag_links (viewer_user_id, tag_id, contact_user_id);
