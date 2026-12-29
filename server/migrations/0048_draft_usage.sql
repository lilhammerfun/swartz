-- Keep the scope as it was before writing. Completion discards the private
-- draft, and later editions no longer tell us how much text was missing.
-- Older commissions have no reliable scope and stay out of comparisons.
ALTER TABLE swartz.textbook_jobs
    ADD COLUMN draft_kind text,
    ADD COLUMN draft_sections integer,
    ADD COLUMN draft_research boolean,
    ADD COLUMN draft_finished_at timestamptz;

CREATE INDEX textbook_comparable_drafts ON swartz.textbook_jobs
    (draft_kind, draft_sections, draft_research, draft_finished_at DESC)
    WHERE draft_finished_at IS NOT NULL;
