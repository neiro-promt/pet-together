-- Link an activity event to the Telegram update that delivered it.
-- Both update_id and (chat_id, message_id) are unique replay barriers.
ALTER TABLE activity_events ADD COLUMN source_update_id INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_source_update
  ON activity_events(source_update_id) WHERE source_update_id IS NOT NULL;
