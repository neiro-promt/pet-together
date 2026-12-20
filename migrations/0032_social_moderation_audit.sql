-- Operator-only moderation history. Never expose this table through player APIs.
CREATE TABLE IF NOT EXISTS social_moderation_audit (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES social_content_reports(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('open','reviewing','resolved','dismissed')),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_moderation_audit_report
  ON social_moderation_audit(report_id, created_at DESC);
