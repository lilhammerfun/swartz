-- A snapshot uses preorder and depth, so nesting is independent of JSON recursion limits.
CREATE TABLE swartz.plan_revisions (
    project_id uuid NOT NULL REFERENCES swartz.projects(id),
    version bigint NOT NULL CHECK (version > 0),
    plan jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (project_id, version)
);

-- Removing a node from a snapshot leaves its experience available to an approved restoration.
CREATE TABLE swartz.learning_nodes (
    project_id uuid NOT NULL REFERENCES swartz.projects(id),
    id uuid NOT NULL,
    progress text NOT NULL DEFAULT 'not_started' CHECK (progress IN ('not_started','explaining','explained')),
    skipped boolean NOT NULL DEFAULT false,
    PRIMARY KEY (project_id, id)
);
ALTER TABLE swartz.projects ADD COLUMN focus_id uuid;
ALTER TABLE swartz.projects ADD FOREIGN KEY (id, focus_id) REFERENCES swartz.learning_nodes(project_id, id);

-- The run identifies the original question, final answer and its chat or subthread.
CREATE TABLE swartz.learning_links (
    project_id uuid NOT NULL,
    node_id uuid NOT NULL,
    run_id uuid NOT NULL REFERENCES swartz.runs(id),
    FOREIGN KEY (project_id, node_id) REFERENCES swartz.learning_nodes(project_id, id),
    PRIMARY KEY (project_id, node_id, run_id)
);
