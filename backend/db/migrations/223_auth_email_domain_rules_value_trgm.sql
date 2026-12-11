-- migrate:no-transaction
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_auth_email_domain_rules_value_trgm
  ON auth_email_domain_rules USING gin (value gin_trgm_ops);
