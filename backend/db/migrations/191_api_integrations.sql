-- API интеграции (/settings/security/integrations): ключи внешних сервисов (DaData, Федресурс и др.).
-- fields — описание полей формы без значений: [{ key, label, type: secret|text|url, required }].
-- values_encrypted — JSON со значениями полей (encrypt_text); секреты наружу не отдаются, только маска.
-- code — системное имя, по нему сервисы читают ключи (apiIntegrationsService.getValues).

CREATE TABLE IF NOT EXISTS api_integrations (
  id SERIAL PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  name_encrypted TEXT NOT NULL,
  description_encrypted TEXT,
  fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  values_encrypted TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
