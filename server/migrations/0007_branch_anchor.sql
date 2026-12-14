-- The source answer is immutable. A block's UTF-16 start disambiguates repeated quotes.
-- Older subthreads have only selected_text and are located from the quote when read.
ALTER TABLE swartz.threads ADD COLUMN source_block_start integer
    CHECK (source_block_start IS NULL OR (source_message_id IS NOT NULL AND source_block_start >= 0));
