-- Keep an invoice with an approved pre-checkout locked to its pair until
-- Telegram reports the payment outcome, even if the Mini App closes it locally.
DROP INDEX IF EXISTS idx_plus_invoice_one_open_per_pair;
CREATE UNIQUE INDEX idx_plus_invoice_one_open_per_pair
ON plus_invoice_intents(pair_id)
WHERE status IN ('pending','active') OR precheckout_approved_at IS NOT NULL;
