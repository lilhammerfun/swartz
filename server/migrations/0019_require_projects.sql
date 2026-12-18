-- Every root conversation and note belongs to an explicit project.
-- Migrate accounts with existing ungrouped root threads or notes into a regular
-- "General" project. Accounts that only have soft-deleted ungrouped history get
-- a soft-deleted tombstone project so clean accounts stay empty while table
-- constraints apply unconditionally.
CREATE TEMP TABLE _migrated_projects (
    owner_id uuid PRIMARY KEY,
    project_id uuid NOT NULL
) ON COMMIT DROP;

WITH ungrouped AS (
    SELECT owner_id,
           bool_or(deleted_at IS NULL) AS has_live
    FROM (
        SELECT owner_id, deleted_at
        FROM swartz.threads
        WHERE id = root_thread_id AND project_id IS NULL
        UNION ALL
        SELECT owner_id, deleted_at
        FROM swartz.notes
        WHERE project_id IS NULL
    ) items
    GROUP BY owner_id
),
inserted AS (
    INSERT INTO swartz.projects (id, owner_id, title, background, deleted_at)
    SELECT gen_random_uuid(),
           owner_id,
           'General',
           '',
           CASE WHEN has_live THEN NULL ELSE now() END
    FROM ungrouped
    RETURNING owner_id, id
)
INSERT INTO _migrated_projects (owner_id, project_id)
SELECT owner_id, id FROM inserted;

UPDATE swartz.threads t
SET project_id = m.project_id
FROM _migrated_projects m
WHERE t.owner_id = m.owner_id
  AND t.id = t.root_thread_id
  AND t.project_id IS NULL;

UPDATE swartz.notes n
SET project_id = m.project_id
FROM _migrated_projects m
WHERE n.owner_id = m.owner_id
  AND n.project_id IS NULL;

ALTER TABLE swartz.notes ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE swartz.threads DROP CONSTRAINT threads_project_root_only;
ALTER TABLE swartz.threads ADD CONSTRAINT threads_project_root_required
    CHECK ((id = root_thread_id) = (project_id IS NOT NULL));
