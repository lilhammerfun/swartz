-- New and existing projects start with the same inline discussion preview.
ALTER TABLE swartz.projects
    ADD COLUMN show_answer_preview boolean NOT NULL DEFAULT true,
    ADD COLUMN answer_preview_lines integer NOT NULL DEFAULT 8 CHECK (answer_preview_lines > 0);
