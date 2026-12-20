-- Index social invitation history for rolling 24-hour per-pet quotas.
CREATE INDEX IF NOT EXISTS idx_social_friend_request_sender_created
  ON social_friend_requests(from_pet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_party_inviter_created
  ON social_party_invitations(inviter_pet_id, created_at DESC);
