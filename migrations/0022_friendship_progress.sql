-- Track verified shared room time for friendship progression.
ALTER TABLE social_friendships ADD COLUMN shared_minutes INTEGER NOT NULL DEFAULT 0 CHECK (shared_minutes >= 0);
CREATE INDEX IF NOT EXISTS idx_social_friendships_progress ON social_friendships(pet_id, friend_pet_id, last_interaction_at);
