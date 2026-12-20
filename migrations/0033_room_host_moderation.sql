-- Host moderation controls for social rooms.
ALTER TABLE social_rooms ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0,1));
CREATE TABLE IF NOT EXISTS social_room_mutes (
  room_id TEXT NOT NULL REFERENCES social_rooms(id) ON DELETE CASCADE,
  muted_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  moderator_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, muted_pet_id),
  CHECK (muted_pet_id <> moderator_pet_id),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_social_room_mutes_expiry
  ON social_room_mutes(room_id, expires_at);
