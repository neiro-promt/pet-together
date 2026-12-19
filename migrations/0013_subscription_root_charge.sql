-- Keep the first charge as the stable Telegram subscription identifier
-- while provider_charge_id continues to track the latest charge for refunds.
ALTER TABLE pair_subscriptions ADD COLUMN subscription_charge_id TEXT;
UPDATE pair_subscriptions
SET subscription_charge_id = provider_charge_id
WHERE subscription_charge_id IS NULL;
