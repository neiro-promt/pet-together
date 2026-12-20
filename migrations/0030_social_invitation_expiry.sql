-- Expire stale social invitations and allow their senders to revoke them.
ALTER TABLE social_friend_requests ADD COLUMN expires_at INTEGER;
UPDATE social_friend_requests
SET expires_at = created_at + 604800000
WHERE expires_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_social_friend_request_expiry
  ON social_friend_requests(status, expires_at);

ALTER TABLE social_party_invitations ADD COLUMN expires_at INTEGER;
UPDATE social_party_invitations
SET expires_at = COALESCE(
  (SELECT starts_at FROM social_parties WHERE social_parties.id = social_party_invitations.party_id),
  created_at
) + 604800000
WHERE expires_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_social_party_invitation_expiry
  ON social_party_invitations(status, expires_at);
