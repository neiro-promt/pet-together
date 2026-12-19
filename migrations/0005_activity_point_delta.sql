-- Persist the exact point delta attached to a deduplicated activity event.
ALTER TABLE activity_events ADD COLUMN points_delta INTEGER NOT NULL DEFAULT 0 CHECK (points_delta IN (0,1));
