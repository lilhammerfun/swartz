-- Edits and background replies must not move items into a reader's recent list.
ALTER TABLE swartz.notes ADD COLUMN last_opened_at timestamptz;
ALTER TABLE swartz.threads ADD COLUMN last_opened_at timestamptz;

-- Books are private. A section keeps its id across renames and moves.
CREATE TABLE swartz.textbook_section_visits (
    book_id uuid NOT NULL REFERENCES swartz.textbooks(id) ON DELETE CASCADE,
    section_id uuid NOT NULL,
    last_opened_at timestamptz NOT NULL,
    PRIMARY KEY (book_id, section_id)
);
