-- Ordered, half-open UTF-16 ranges in the visible answer, ignoring layout whitespace.
-- Startup resolves old Markdown quotations with the same parser used by new branches.
-- An empty array records an ambiguous source, preserving the original excerpt.
ALTER TABLE swartz.threads ADD COLUMN source_ranges jsonb
    CHECK (source_ranges IS NULL OR
        (source_message_id IS NOT NULL AND jsonb_typeof(source_ranges) = 'array'));
