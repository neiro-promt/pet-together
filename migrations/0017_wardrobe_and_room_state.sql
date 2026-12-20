-- Pair-shared wardrobe slots and validated room decoration state.
CREATE TABLE IF NOT EXISTS pair_equipped_items (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL CHECK (slot_key IN ('head','neck','body','back','face','effect')),
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, slot_key),
  UNIQUE (pair_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_pair_equipped_items_item ON pair_equipped_items(item_id);
