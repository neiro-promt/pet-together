CREATE TABLE plus_invoice_intents (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  payer_telegram_user_id TEXT NOT NULL,
  invoice_payload_hash TEXT NOT NULL UNIQUE,
  amount_stars INTEGER NOT NULL CHECK (amount_stars BETWEEN 1 AND 10000),
  currency TEXT NOT NULL DEFAULT 'XTR' CHECK (currency = 'XTR'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX idx_plus_invoice_pair ON plus_invoice_intents(pair_id, created_at);
