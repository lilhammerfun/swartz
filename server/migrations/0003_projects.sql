-- Personal projects group root chats; subthreads inherit membership through their root.
CREATE TABLE swartz.projects (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES swartz.users(id),
    title text NOT NULL CHECK (btrim(title) <> ''),
    background text NOT NULL DEFAULT '',
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, id)
);
CREATE INDEX projects_owner_live_idx ON swartz.projects(owner_id, updated_at DESC, id)
    WHERE deleted_at IS NULL;

ALTER TABLE swartz.threads ADD COLUMN project_id uuid;
ALTER TABLE swartz.threads ADD CONSTRAINT threads_project_owner_fk
    FOREIGN KEY (owner_id, project_id) REFERENCES swartz.projects(owner_id, id);
ALTER TABLE swartz.threads ADD CONSTRAINT threads_project_root_only
    CHECK (project_id IS NULL OR id = root_thread_id);
CREATE INDEX threads_project_idx ON swartz.threads(owner_id, project_id)
    WHERE project_id IS NOT NULL;
