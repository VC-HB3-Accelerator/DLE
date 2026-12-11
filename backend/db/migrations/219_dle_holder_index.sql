-- UP Migration
-- Восстанавливаемый индекс публичных адресов держателей DLE.
-- Балансы и права по этим адресам всегда повторно читаются из блокчейна.

CREATE TABLE IF NOT EXISTS dle_holder_index (
  chain_id BIGINT NOT NULL,
  dle_address TEXT NOT NULL,
  holder_address TEXT NOT NULL,
  first_seen_block BIGINT NOT NULL,
  last_seen_block BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chain_id, dle_address, holder_address)
);

CREATE INDEX IF NOT EXISTS dle_holder_index_contract_idx
  ON dle_holder_index (chain_id, dle_address);

CREATE TABLE IF NOT EXISTS dle_holder_sync_state (
  chain_id BIGINT NOT NULL,
  dle_address TEXT NOT NULL,
  creation_block BIGINT,
  last_scanned_block BIGINT NOT NULL,
  last_scanned_block_hash TEXT,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chain_id, dle_address)
);

-- DOWN Migration
-- DROP TABLE IF EXISTS dle_holder_sync_state;
-- DROP TABLE IF EXISTS dle_holder_index;
