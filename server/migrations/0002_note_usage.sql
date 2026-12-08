-- Opening a note is account activity, not a document revision.
ALTER TABLE swartz.notes ADD COLUMN last_used_at timestamptz;
CREATE INDEX notes_recent_use ON swartz.notes(owner_id, last_used_at DESC)
    WHERE deleted_at IS NULL AND last_used_at IS NOT NULL;
