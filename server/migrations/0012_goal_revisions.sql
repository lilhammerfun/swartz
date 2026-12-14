-- The largest version per project is current. Ownership follows the project.
CREATE TABLE swartz.goal_revisions (
    project_id uuid NOT NULL REFERENCES swartz.projects(id),
    version bigint NOT NULL CHECK (version > 0),
    markdown text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (project_id, version)
);
