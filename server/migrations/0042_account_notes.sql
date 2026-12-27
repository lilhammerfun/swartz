-- Preserve historical project attribution for study activity. New notes belong to the account alone.
ALTER TABLE swartz.notes ALTER COLUMN project_id DROP NOT NULL;
