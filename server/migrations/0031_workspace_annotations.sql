-- A session can start beside a whole chat, without fabricating a message or quote.
ALTER TABLE swartz.threads DROP CONSTRAINT threads_check1,
    ADD CONSTRAINT threads_origin CHECK (
      (root_thread_id = id AND source_thread_id IS NULL AND source_message_id IS NULL
        AND selected_text IS NULL AND inherited_messages = '[]'::jsonb)
      OR (root_thread_id <> id AND source_thread_id IS NOT NULL AND (
        (source_message_id IS NOT NULL AND selected_text IS NOT NULL AND btrim(selected_text) <> '')
        OR (source_message_id IS NULL AND selected_text IS NULL AND inherited_messages = '[]'::jsonb)
      ))
    );

-- Reading locations survive edits. Per-turn context is captured separately at send time.
CREATE TABLE swartz.note_quotes (
    thread_id uuid PRIMARY KEY REFERENCES swartz.threads(id),
    note_id uuid NOT NULL REFERENCES swartz.notes(id),
    version bigint NOT NULL CHECK (version > 0),
    quote text,
    source_ranges jsonb,
    CHECK ((quote IS NULL) = (source_ranges IS NULL))
);
CREATE INDEX note_quote_threads ON swartz.note_quotes(note_id);
ALTER TABLE swartz.textbook_quotes ADD COLUMN source_ranges jsonb;
