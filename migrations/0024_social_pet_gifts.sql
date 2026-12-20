-- Pet-to-pet cosmetic transfers with explicit giftability and idempotent ledger.
ALTER TABLE shop_catalog ADD COLUMN giftable INTEGER NOT NULL DEFAULT 0 CHECK (giftable IN (0,1));

UPDATE shop_catalog
SET giftable = 1
WHERE category IN ('accessory','effect','skin','seasonal');

CREATE TABLE social_pet_gift_transfers (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  sender_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  recipient_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  sender_pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  recipient_pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  created_at INTEGER NOT NULL,
  UNIQUE(sender_pair_id, idempotency_key),
  CHECK(sender_pet_id <> recipient_pet_id),
  CHECK(sender_pair_id <> recipient_pair_id)
);

CREATE INDEX idx_social_gifts_recipient
  ON social_pet_gift_transfers(recipient_pet_id, created_at DESC);
CREATE INDEX idx_social_gifts_sender
  ON social_pet_gift_transfers(sender_pet_id, created_at DESC);
