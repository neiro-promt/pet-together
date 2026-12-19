-- Invoice links are short-lived until the first payment succeeds.
-- Once paid, the intent remains active as the stable identifier for renewals.
ALTER TABLE plus_invoice_intents RENAME TO plus_invoice_intents_old;

CREATE TABLE plus_invoice_intents (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  payer_telegram_user_id TEXT NOT NULL,
  invoice_payload_hash TEXT NOT NULL UNIQUE,
  amount_stars INTEGER NOT NULL CHECK (amount_stars BETWEEN 1 AND 10000),
  currency TEXT NOT NULL DEFAULT 'XTR' CHECK (currency = 'XTR'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);

INSERT INTO plus_invoice_intents (
  id, pair_id, payer_telegram_user_id, invoice_payload_hash, amount_stars,
  currency, status, created_at, expires_at, revoked_at
)
SELECT
  id, pair_id, payer_telegram_user_id, invoice_payload_hash, amount_stars,
  currency, status, created_at,
  CASE WHEN status = 'active' THEN NULL ELSE created_at + 900000 END,
  revoked_at
FROM plus_invoice_intents_old;

DROP TABLE plus_invoice_intents_old;

CREATE INDEX idx_plus_invoice_pair ON plus_invoice_intents(pair_id, created_at);
CREATE UNIQUE INDEX idx_plus_invoice_one_open_per_pair
  ON plus_invoice_intents(pair_id)
  WHERE status IN ('pending','active');
