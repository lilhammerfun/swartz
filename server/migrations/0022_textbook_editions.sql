-- Internal revision numbers remain permanent targets for old links and annotations.
-- Historical edits had no semantic classification. Start at the current snapshot.
ALTER TABLE swartz.textbook_revisions
    ADD COLUMN edition text,
    ADD COLUMN goal_version bigint,
    ADD COLUMN plan_version bigint;
CREATE UNIQUE INDEX textbook_editions ON swartz.textbook_revisions(book_id, edition);

UPDATE swartz.textbook_revisions r SET
    edition = CASE WHEN r.version = (SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=b.id) THEN '1.0.0' END,
    goal_version = (SELECT max(version) FROM swartz.goal_revisions WHERE project_id=b.project_id
        AND (created_at <= r.created_at OR r.version = (SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=b.id))),
    plan_version = (SELECT max(version) FROM swartz.plan_revisions WHERE project_id=b.project_id
        AND (created_at <= r.created_at OR r.version = (SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=b.id)))
FROM swartz.textbooks b WHERE b.id=r.book_id;

-- A null section targets the entire table of contents of the quoted snapshot.
ALTER TABLE swartz.textbook_quotes ALTER COLUMN section_id DROP NOT NULL,
    ADD CHECK (section_id IS NOT NULL OR (NOT heading AND occurrence=0));
