-- Each private book keeps the first downloaded original at a given public URL.
-- Revisions retain portable Markdown; no binary data enters model context.
CREATE TABLE swartz.textbook_images (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    book_id uuid NOT NULL REFERENCES swartz.textbooks(id) ON DELETE CASCADE,
    source_url text NOT NULL CHECK (octet_length(source_url) BETWEEN 1 AND 2048),
    page_url text NOT NULL,
    mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
    data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 5242880),
    UNIQUE (book_id, source_url)
);
