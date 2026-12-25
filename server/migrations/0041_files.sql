-- A UUID is the immutable object key. Business references, never the S3 path,
-- establish retention. Removed drafts get a grace period before reclamation.
CREATE TABLE swartz.files (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES swartz.users(id),
    filename text NOT NULL,
    mime text NOT NULL,
    size bigint NOT NULL CHECK (size >= 0),
    checksum text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    ready boolean NOT NULL DEFAULT false,
    unreferenced_at timestamptz DEFAULT now(),
    deleted_at timestamptz,
    purged_at timestamptz
);
CREATE INDEX files_owner ON swartz.files(owner_id);
CREATE INDEX files_pending ON swartz.files(unreferenced_at) WHERE purged_at IS NULL;
CREATE TABLE swartz.note_files (
    note_id uuid NOT NULL REFERENCES swartz.notes(id) ON DELETE CASCADE,
    file_id uuid NOT NULL REFERENCES swartz.files(id),
    PRIMARY KEY(note_id,file_id)
);
CREATE INDEX note_files_object ON swartz.note_files(file_id);
CREATE TABLE swartz.message_files (
    message_id uuid NOT NULL REFERENCES swartz.messages(id) ON DELETE CASCADE,
    file_id uuid NOT NULL REFERENCES swartz.files(id),
    PRIMARY KEY(message_id,file_id)
);
CREATE INDEX message_files_object ON swartz.message_files(file_id);
ALTER TABLE swartz.textbook_images
    ADD COLUMN file_id uuid REFERENCES swartz.files(id),
    ALTER COLUMN data DROP NOT NULL,
    ADD CONSTRAINT textbook_image_source CHECK ((file_id IS NULL) <> (data IS NULL));
CREATE INDEX textbook_files_object ON swartz.textbook_images(file_id);
ALTER TABLE swartz.session_objects
    ADD COLUMN file_id uuid REFERENCES swartz.files(id),
    ALTER COLUMN bytes DROP NOT NULL,
    ADD CONSTRAINT session_object_source CHECK ((file_id IS NULL) <> (bytes IS NULL) AND (NOT is_log OR file_id IS NULL));
CREATE INDEX session_files_object ON swartz.session_objects(file_id);

-- Serialize new references against cleanup. Removing one reference only
-- schedules a recheck; another note, edition or thread may still need the file.
CREATE FUNCTION swartz.track_file_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND OLD.file_id IS NOT NULL THEN
        UPDATE swartz.files SET unreferenced_at=now() WHERE id=OLD.file_id;
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.file_id IS NOT NULL THEN
        UPDATE swartz.files SET unreferenced_at=NULL WHERE id=NEW.file_id AND ready AND deleted_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'unavailable file reference'; END IF;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER note_file AFTER INSERT OR DELETE OR UPDATE OF file_id ON swartz.note_files FOR EACH ROW EXECUTE FUNCTION swartz.track_file_reference();
CREATE TRIGGER message_file AFTER INSERT OR DELETE OR UPDATE OF file_id ON swartz.message_files FOR EACH ROW EXECUTE FUNCTION swartz.track_file_reference();
CREATE TRIGGER textbook_file AFTER INSERT OR DELETE OR UPDATE OF file_id ON swartz.textbook_images FOR EACH ROW EXECUTE FUNCTION swartz.track_file_reference();
CREATE TRIGGER session_file AFTER INSERT OR DELETE OR UPDATE OF file_id ON swartz.session_objects FOR EACH ROW EXECUTE FUNCTION swartz.track_file_reference();
