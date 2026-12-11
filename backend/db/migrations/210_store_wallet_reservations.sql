CREATE INDEX IF NOT EXISTS store_orders_wallet_reservations_idx
  ON store_orders (product_id, lower(buyer), status, expires_at);

CREATE INDEX IF NOT EXISTS store_checkouts_awaiting_expiry_idx
  ON store_checkouts (expires_at)
  WHERE status = 'awaiting_payment';
