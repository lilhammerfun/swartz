-- Keep only timing boundaries, independent of chat retention and current plan membership.
CREATE TABLE swartz.study_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES swartz.projects(id),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind text NOT NULL CHECK (kind IN ('talk','focus','settings','pause')),
    focus_id uuid,
    daily_minutes integer CHECK (daily_minutes > 0),
    pause_days integer CHECK (pause_days > 0),
    FOREIGN KEY (project_id, focus_id) REFERENCES swartz.learning_nodes(project_id,id),
    CHECK ((kind='settings') = (daily_minutes IS NOT NULL AND pause_days IS NOT NULL))
);
CREATE INDEX study_events_project_time ON swartz.study_events(project_id, occurred_at, id);
