-- A project can start a textbook from an answer, before a learning plan exists.
-- Preserve the original plan reference on books that have one.
ALTER TABLE swartz.projects ADD COLUMN auto_systematize boolean NOT NULL DEFAULT false;
ALTER TABLE swartz.textbooks
    ALTER COLUMN origin_plan DROP NOT NULL,
    ADD FOREIGN KEY (project_id) REFERENCES swartz.projects(id),
    ADD UNIQUE (project_id);

-- A selection is an independent editorial input, even on a previously used answer.
-- Index its digest so a long passage does not exceed PostgreSQL's index tuple limit.
ALTER TABLE swartz.textbook_jobs
    DROP CONSTRAINT textbook_jobs_book_id_run_id_key,
    ADD COLUMN excerpt text CHECK (btrim(excerpt) <> '');
CREATE UNIQUE INDEX textbook_source ON swartz.textbook_jobs
    (book_id, run_id, coalesce(md5(excerpt), ''));
