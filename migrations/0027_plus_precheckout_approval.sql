-- Remember a Telegram-approved pre-checkout so a late successful-payment
-- webhook is not lost if the Mini App revokes the local pending invoice.
ALTER TABLE plus_invoice_intents
ADD COLUMN precheckout_approved_at INTEGER;
