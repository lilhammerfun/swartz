-- The first accepted plan seeds a private book. Further plan versions do not
-- replace the book or prescribe a second table of contents.
ALTER TABLE swartz.projects
    ADD COLUMN outline_depth integer NOT NULL DEFAULT 3 CHECK (outline_depth > 0),
    ADD COLUMN author_connection uuid,
    ADD COLUMN author_model text,
    ADD CHECK ((author_connection IS NULL) = (author_model IS NULL));

CREATE TABLE swartz.textbooks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    origin_plan bigint NOT NULL,
    FOREIGN KEY (project_id, origin_plan) REFERENCES swartz.plan_revisions(project_id, version),
    UNIQUE (project_id, origin_plan)
);

-- A snapshot commits the outline, sources and explanations together. The latest
-- version is the only current manuscript. Reversals append to the same history.
CREATE TABLE swartz.textbook_revisions (
    book_id uuid NOT NULL REFERENCES swartz.textbooks(id),
    version bigint NOT NULL CHECK (version > 0),
    manuscript jsonb NOT NULL,
    reason text NOT NULL,
    undo_of bigint,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (book_id, version),
    FOREIGN KEY (book_id, undo_of) REFERENCES swartz.textbook_revisions(book_id, version)
);

-- The run is both the input pointer and the idempotency key. No keys, prompts
-- or copied conversation histories are stored here. A proposal is not a revision.
CREATE TABLE swartz.textbook_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    book_id uuid NOT NULL REFERENCES swartz.textbooks(id),
    run_id uuid NOT NULL REFERENCES swartz.runs(id),
    status text NOT NULL DEFAULT 'queued' CHECK (status IN
        ('queued','writing','proposed','failed','done','declined','deferred')),
    base_version bigint,
    proposal jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (book_id, run_id),
    CHECK ((proposal IS NOT NULL) = (status IN ('proposed','deferred'))),
    CHECK ((error IS NOT NULL) = (status = 'failed'))
);
CREATE UNIQUE INDEX textbook_one_editor ON swartz.textbook_jobs(book_id)
    WHERE status IN ('writing', 'proposed', 'deferred');
CREATE INDEX textbook_pending ON swartz.textbook_jobs(created_at) WHERE status='queued';

-- A genuine chat with a book origin. Its quote is independent of the message
-- branch foreign key. Nested replies still use the ordinary conversation model.
CREATE TABLE swartz.textbook_quotes (
    thread_id uuid PRIMARY KEY REFERENCES swartz.threads(id),
    book_id uuid NOT NULL,
    version bigint NOT NULL,
    section_id uuid NOT NULL,
    quote text NOT NULL CHECK (btrim(quote) <> ''),
    heading boolean NOT NULL DEFAULT false,
    occurrence integer NOT NULL CHECK (occurrence >= 0),
    FOREIGN KEY (book_id, version) REFERENCES swartz.textbook_revisions(book_id,version)
);
CREATE INDEX textbook_quote_sections ON swartz.textbook_quotes(book_id,section_id);
