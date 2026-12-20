-- Keep shared-room progression timing independent from other social interactions.
ALTER TABLE social_friendships ADD COLUMN last_progress_at INTEGER NOT NULL DEFAULT 0;
UPDATE social_friendships SET last_progress_at = last_interaction_at;
CREATE INDEX IF NOT EXISTS idx_social_friendships_progress_clock ON social_friendships(pet_id, friend_pet_id, last_progress_at);
