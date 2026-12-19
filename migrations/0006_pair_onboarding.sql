-- Pair onboarding: private invite tokens and explicit privacy consent.
CREATE TABLE IF NOT EXISTS pair_invites (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','revoked','expired')),
  FOREIGN KEY (pair_id, created_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id),
  FOREIGN KEY (pair_id, accepted_by_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_pair_invites_pair_status ON pair_invites(pair_id,status);

CREATE TABLE IF NOT EXISTS member_privacy_consents (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  telegram_user_id TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  consented_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (pair_id, telegram_user_id, consent_version),
  FOREIGN KEY (pair_id, telegram_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
