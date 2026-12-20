-- Explicit, pair-owned invitations for scheduled and live social parties.
CREATE TABLE IF NOT EXISTS social_party_invitations (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES social_parties(id) ON DELETE CASCADE,
  inviter_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  invitee_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (inviter_pet_id <> invitee_pet_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_social_party_invite_pending
  ON social_party_invitations(party_id, invitee_pet_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_social_party_invite_inbox
  ON social_party_invitations(invitee_pet_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_party_invite_outbox
  ON social_party_invitations(inviter_pet_id, status, created_at DESC);
