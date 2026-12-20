-- Player safety controls: block, mute and report without exposing private Telegram identifiers.
CREATE TABLE IF NOT EXISTS social_pet_blocks (
  blocker_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  blocked_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_pet_id, blocked_pet_id),
  CHECK (blocker_pet_id <> blocked_pet_id)
);
CREATE INDEX IF NOT EXISTS idx_social_pet_blocks_blocked ON social_pet_blocks(blocked_pet_id);

CREATE TABLE IF NOT EXISTS social_pet_mutes (
  muter_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  muted_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (muter_pet_id, muted_pet_id),
  CHECK (muter_pet_id <> muted_pet_id)
);

CREATE TABLE IF NOT EXISTS social_content_reports (
  id TEXT PRIMARY KEY,
  reporter_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  target_pet_id TEXT REFERENCES pets(id) ON DELETE SET NULL,
  room_id TEXT REFERENCES social_rooms(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('spam','harassment','inappropriate','impersonation','other')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
  created_at INTEGER NOT NULL,
  CHECK (target_pet_id IS NOT NULL OR room_id IS NOT NULL),
  CHECK (length(details) <= 300)
);
CREATE INDEX IF NOT EXISTS idx_social_reports_queue ON social_content_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_social_reports_reporter ON social_content_reports(reporter_pet_id, created_at DESC);
