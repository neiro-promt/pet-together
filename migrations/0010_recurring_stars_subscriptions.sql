-- Preserve each recurring charge as its own transaction while allowing
-- Telegram to reuse the same invoice payload for monthly renewals.
ALTER TABLE pair_subscriptions
  ADD COLUMN payer_telegram_user_id TEXT;
ALTER TABLE pair_subscriptions
  ADD COLUMN auto_renew_enabled INTEGER NOT NULL DEFAULT 1
  CHECK (auto_renew_enabled IN (0, 1));

CREATE TABLE payment_transactions_v2 (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'telegram_stars',
  telegram_payment_charge_id TEXT NOT NULL UNIQUE,
  invoice_payload_hash TEXT NOT NULL,
  payer_telegram_user_id TEXT,
  amount_stars INTEGER NOT NULL CHECK (amount_stars > 0),
  currency TEXT NOT NULL DEFAULT 'XTR',
  status TEXT NOT NULL CHECK (status IN ('pending','paid','refunded','failed')),
  is_recurring INTEGER NOT NULL DEFAULT 0 CHECK (is_recurring IN (0, 1)),
  subscription_expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO payment_transactions_v2 (
  id, pair_id, provider, telegram_payment_charge_id, invoice_payload_hash,
  amount_stars, currency, status, created_at, updated_at
)
SELECT
  id, pair_id, provider, telegram_payment_charge_id, invoice_payload_hash,
  amount_stars, currency, status, created_at, updated_at
FROM payment_transactions;

DROP TABLE payment_transactions;
ALTER TABLE payment_transactions_v2 RENAME TO payment_transactions;

CREATE INDEX idx_payment_payload_hash ON payment_transactions(invoice_payload_hash);
CREATE INDEX idx_payment_pair_created ON payment_transactions(pair_id, created_at);
CREATE INDEX idx_payment_payer ON payment_transactions(payer_telegram_user_id);
