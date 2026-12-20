-- Atomic per-user authenticated API request buckets.
-- Read and write buckets are independent and expire opportunistically.
CREATE TABLE IF NOT EXISTS api_rate_limits (
  scope_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expiry
  ON api_rate_limits(expires_at);
