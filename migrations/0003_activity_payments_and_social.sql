-- Pet Together: idempotency, achievements, gifts and seasonal content foundations.
-- This migration stores event metadata only; never store Telegram message text.

CREATE TABLE IF NOT EXISTS telegram_update_receipts (
  update_id INTEGER PRIMARY KEY,
  update_kind TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','processed','ignored','failed'))
);

CREATE TABLE IF NOT EXISTS achievements (
  achievement_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  icon_asset_key TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 0 CHECK (is_secret IN (0,1)),
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1))
);

CREATE TABLE IF NOT EXISTS pair_achievements (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL REFERENCES achievements(achievement_id),
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS gift_transfers (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  offered_by_user_id TEXT NOT NULL,
  accepted_by_user_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled','expired')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  FOREIGN KEY (pair_id, offered_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id),
  FOREIGN KEY (pair_id, accepted_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_gift_transfers_pair_status
  ON gift_transfers(pair_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS seasonal_collections (
  collection_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1)),
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS seasonal_collection_items (
  collection_id TEXT NOT NULL REFERENCES seasonal_collections(collection_id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  PRIMARY KEY (collection_id, item_id)
);

CREATE TABLE IF NOT EXISTS pair_collection_progress (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES seasonal_collections(collection_id),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  completed_at INTEGER,
  PRIMARY KEY (pair_id, collection_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_pair_status
  ON payment_transactions(pair_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_progress_day
  ON daily_progress(event_day, pair_id);
CREATE INDEX IF NOT EXISTS idx_quests_available
  ON quests(is_available, plus_only);
