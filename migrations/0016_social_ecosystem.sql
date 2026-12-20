-- Social layer: every pair-owned pet gets one independently addressable social identity.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS social_pet_profiles (
  pet_id TEXT PRIMARY KEY REFERENCES pets(id) ON DELETE CASCADE,
  pair_id TEXT NOT NULL UNIQUE REFERENCES pairs(id) ON DELETE CASCADE,
  public_handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT 'Питомец',
  bio TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','friends','private')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_profiles_visibility ON social_pet_profiles(visibility, updated_at DESC);

CREATE TABLE IF NOT EXISTS social_friend_requests (
  id TEXT PRIMARY KEY,
  from_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  to_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (from_pet_id <> to_pet_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_social_pending_friend_request
  ON social_friend_requests(from_pet_id, to_pet_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_social_friend_inbox ON social_friend_requests(to_pet_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS social_friendships (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  friend_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  friendship_level INTEGER NOT NULL DEFAULT 1 CHECK (friendship_level BETWEEN 1 AND 10),
  created_at INTEGER NOT NULL,
  last_interaction_at INTEGER NOT NULL,
  UNIQUE (pet_id, friend_pet_id),
  CHECK (pet_id <> friend_pet_id)
);
CREATE INDEX IF NOT EXISTS idx_social_friendships_pet ON social_friendships(pet_id, friendship_level DESC);

CREATE TABLE IF NOT EXISTS social_rooms (
  id TEXT PRIMARY KEY,
  owner_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  theme_key TEXT NOT NULL DEFAULT 'cozy',
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  invite_code TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 8 CHECK (capacity BETWEEN 2 AND 24),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_rooms_public ON social_rooms(visibility, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS social_room_members (
  room_id TEXT NOT NULL REFERENCES social_rooms(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  presence_state TEXT NOT NULL DEFAULT 'idle' CHECK (presence_state IN ('idle','wave','dance','sit','sleep','play','cheer')),
  last_seen_at INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, pet_id)
);
CREATE INDEX IF NOT EXISTS idx_social_room_presence ON social_room_members(room_id, last_seen_at);

CREATE TABLE IF NOT EXISTS social_room_events (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES social_rooms(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('emote','move','gift','game')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_room_events_recent ON social_room_events(room_id, created_at DESC);

CREATE TABLE IF NOT EXISTS social_parties (
  id TEXT PRIMARY KEY,
  owner_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES social_rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  theme_key TEXT NOT NULL,
  starts_at INTEGER,
  ends_at INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','ended','cancelled')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_parties_schedule ON social_parties(status, starts_at);

CREATE TABLE IF NOT EXISTS social_clubs (
  id TEXT PRIMARY KEY,
  owner_pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS social_club_members (
  club_id TEXT NOT NULL REFERENCES social_clubs(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','moderator','member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (club_id, pet_id)
);

-- Federation is opt-in. Third-party bots never receive direct access to D1 or Telegram IDs.
CREATE TABLE IF NOT EXISTS federation_apps (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE,
  client_secret_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS federation_authorization_codes (
  code_hash TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES federation_apps(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  scopes TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS federation_access_tokens (
  token_hash TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES federation_apps(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  scopes TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_federation_tokens_app ON federation_access_tokens(app_id, expires_at);
