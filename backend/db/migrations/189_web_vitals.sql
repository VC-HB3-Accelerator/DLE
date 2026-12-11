-- Web Vitals реальных посетителей (POST /api/vitals). Хранение 90 дней (чистит сам маршрут).
-- p75 по типу страницы:
--   SELECT page_kind, metric, device, count(*),
--          percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75
--   FROM web_vitals WHERE created_at > now() - interval '7 days'
--   GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

CREATE TABLE IF NOT EXISTS web_vitals (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metric TEXT NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  rating TEXT,
  page_kind TEXT NOT NULL,
  page_path TEXT NOT NULL,
  device TEXT NOT NULL,
  connection TEXT,
  navigation_type TEXT
);

CREATE INDEX IF NOT EXISTS idx_web_vitals_kind_metric_created
  ON web_vitals (page_kind, metric, created_at);
CREATE INDEX IF NOT EXISTS idx_web_vitals_created
  ON web_vitals (created_at);
