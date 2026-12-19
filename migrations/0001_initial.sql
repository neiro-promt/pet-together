-- Pet Together: initial Cloudflare D1 schema
-- Message bodies are intentionally never stored. Store only identifiers and aggregate activity.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS pairs (
  id TEXT PRIMARY KEY,
  telegram_chat_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'forming' CHECK (status IN ('forming','active','closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pair_members (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  telegram_user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_pair_members_user ON pair_members(telegram_user_id);

-- Public records contain neutral copy only. No creature names or species hints.
CREATE TABLE IF NOT EXISTS egg_catalog_public (
  egg_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  visual_asset_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1))
);

-- Private server-only mapping. Never expose this table through client/API responses.
CREATE TABLE IF NOT EXISTS egg_species_secret (
  egg_id TEXT PRIMARY KEY REFERENCES egg_catalog_public(egg_id),
  species_key TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS pair_egg_selections (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  egg_id TEXT NOT NULL REFERENCES egg_catalog_public(egg_id),
  proposed_by_user_id TEXT NOT NULL,
  confirmed_by_user_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','cancelled','superseded')),
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  FOREIGN KEY (pair_id, proposed_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id),
  FOREIGN KEY (pair_id, confirmed_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_selection_per_pair
  ON pair_egg_selections(pair_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_pair_selections_latest
  ON pair_egg_selections(pair_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pets (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL UNIQUE REFERENCES pairs(id) ON DELETE CASCADE,
  egg_id TEXT NOT NULL REFERENCES egg_catalog_public(egg_id),
  species_key TEXT NOT NULL,
  total_points INTEGER NOT NULL DEFAULT 0 CHECK (total_points BETWEEN 0 AND 54000),
  stage_key TEXT NOT NULL DEFAULT 'egg',
  hatched_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_events (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  telegram_chat_id TEXT NOT NULL,
  telegram_message_id TEXT NOT NULL,
  telegram_user_id TEXT NOT NULL,
  event_day TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  counted INTEGER NOT NULL DEFAULT 0 CHECK (counted IN (0,1)),
  UNIQUE (telegram_chat_id, telegram_message_id),
  FOREIGN KEY (pair_id, telegram_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_activity_pair_day
  ON activity_events(pair_id, event_day, counted);

CREATE TABLE IF NOT EXISTS daily_progress (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  event_day TEXT NOT NULL,
  counted_messages INTEGER NOT NULL DEFAULT 0 CHECK (counted_messages >= 0),
  points_awarded INTEGER NOT NULL DEFAULT 0 CHECK (points_awarded >= 0),
  tier_key TEXT NOT NULL DEFAULT 'free' CHECK (tier_key IN ('free','plus')),
  multiplier INTEGER NOT NULL DEFAULT 1 CHECK (multiplier IN (1,2)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, event_day)
);

CREATE TABLE IF NOT EXISTS pair_subscriptions (
  pair_id TEXT PRIMARY KEY REFERENCES pairs(id) ON DELETE CASCADE,
  tier_key TEXT NOT NULL DEFAULT 'free' CHECK (tier_key IN ('free','plus')),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive','active','grace','refunded')),
  provider_charge_id TEXT UNIQUE,
  starts_at INTEGER,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'telegram_stars',
  telegram_payment_charge_id TEXT NOT NULL UNIQUE,
  invoice_payload_hash TEXT NOT NULL UNIQUE,
  amount_stars INTEGER NOT NULL CHECK (amount_stars > 0),
  currency TEXT NOT NULL DEFAULT 'XTR',
  status TEXT NOT NULL CHECK (status IN ('pending','paid','refunded','failed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pet_pair ON pets(pair_id);
