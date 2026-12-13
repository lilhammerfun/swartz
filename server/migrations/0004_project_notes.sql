-- Each project is its own notebook. Preserve existing notebook identities and
-- note links, including when a project and a notebook share a display name.
INSERT INTO swartz.projects (id, owner_id, title, created_at, updated_at, deleted_at)
SELECT id, owner_id, title, created_at, updated_at, deleted_at FROM swartz.folders;

ALTER TABLE swartz.notes DROP CONSTRAINT notes_folder_id_owner_id_fkey;
ALTER TABLE swartz.notes RENAME COLUMN folder_id TO project_id;
ALTER TABLE swartz.notes ADD CONSTRAINT notes_project_owner_fk
    FOREIGN KEY (owner_id, project_id) REFERENCES swartz.projects(owner_id, id);
ALTER INDEX swartz.notes_folder_updated_idx RENAME TO notes_project_updated_idx;

-- Retain the original hierarchy for historical records. New writes use projects.
ALTER TABLE swartz.folders RENAME TO legacy_folders;
