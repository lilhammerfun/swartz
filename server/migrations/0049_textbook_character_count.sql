-- Count Unicode characters in section bodies once per immutable edition.
CREATE FUNCTION swartz.textbook_character_count(manuscript jsonb)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT coalesce(sum(char_length(section->>'markdown')), 0)
    FROM jsonb_array_elements(manuscript->'sections') AS section
$$;

ALTER TABLE swartz.textbook_revisions ADD COLUMN character_count bigint
    GENERATED ALWAYS AS (swartz.textbook_character_count(manuscript)) STORED;
