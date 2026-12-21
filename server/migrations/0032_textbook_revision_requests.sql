-- An explicit chat request owns its editorial input. The existing partial unique
-- index on (book_id, run_id, coalesced excerpt digest) also excludes a second
-- automatic job for this turn, while preserving independent manual selections.
ALTER TABLE swartz.textbook_jobs ADD COLUMN revision_requests jsonb
    CHECK (revision_requests IS NULL OR (
        excerpt IS NULL AND generation IS NULL AND jsonb_array_length(revision_requests) > 0
    ));
