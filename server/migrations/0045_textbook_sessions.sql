-- One account default, with an optional per-project override. Existing submitted jobs stay due.
ALTER TABLE swartz.users ADD COLUMN textbook_idle_minutes integer NOT NULL DEFAULT 30
    CHECK (textbook_idle_minutes IN (15, 30, 60));
ALTER TABLE swartz.projects ADD COLUMN textbook_idle_minutes integer
    CHECK (textbook_idle_minutes IN (15, 30, 60));

-- A departure can precede the final answer. Never discard an in-flight turn.
ALTER TABLE swartz.threads ADD COLUMN last_left_at timestamptz;
ALTER TABLE swartz.textbook_jobs
    ADD COLUMN batch_thread uuid REFERENCES swartz.threads(id),
    ADD COLUMN batch_runs uuid[],
    ADD COLUMN ready_at timestamptz;
CREATE UNIQUE INDEX textbook_open_batch ON swartz.textbook_jobs (book_id, batch_thread)
    WHERE status='queued' AND batch_thread IS NOT NULL;
