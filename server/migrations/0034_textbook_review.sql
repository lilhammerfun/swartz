-- Keep the existing automatic-editing opt-in for legacy projects and older servers.
-- New projects explicitly enable editing. Approval is independent of model billing.
ALTER TABLE swartz.projects ADD COLUMN review_textbook boolean NOT NULL DEFAULT true;

-- A writer may extend a pending draft. A replacement has its own decision identity.
DROP INDEX swartz.textbook_one_editor;
CREATE UNIQUE INDEX textbook_one_writer ON swartz.textbook_jobs(book_id)
    WHERE status='writing';
CREATE UNIQUE INDEX textbook_one_preview ON swartz.textbook_jobs(book_id)
    WHERE status IN ('proposed','deferred');
ALTER TABLE swartz.textbook_jobs
    -- Legacy work publishes only the first edition directly. Resolve that at execution time.
    ADD COLUMN review_required boolean,
    ADD COLUMN superseded_by uuid REFERENCES swartz.textbook_jobs(id);
