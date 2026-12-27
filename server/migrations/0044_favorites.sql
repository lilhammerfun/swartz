-- Favorites follow the private resource through renames and account merges.
-- Section IDs belong to the book and survive outline changes across editions.
CREATE TABLE swartz.favorites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    note_id uuid REFERENCES swartz.notes(id) ON DELETE CASCADE,
    book_id uuid REFERENCES swartz.textbooks(id) ON DELETE CASCADE,
    section_id uuid,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CHECK (num_nonnulls(note_id, book_id) = 1),
    CHECK (section_id IS NULL OR book_id IS NOT NULL),
    UNIQUE NULLS NOT DISTINCT (note_id, book_id, section_id)
);
