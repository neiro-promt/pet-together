-- One-use signed WebSocket tickets prevent replay of a copied room URL.
CREATE TABLE IF NOT EXISTS social_room_session_tickets (
  nonce_hash TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES social_rooms(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_room_tickets_expiry ON social_room_session_tickets(expires_at);
