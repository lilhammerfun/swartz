-- Plan-based commissions have no originating conversation. Keep the existing
-- unique writer and review slots for both types of editorial work.
ALTER TABLE swartz.textbook_jobs
    ALTER COLUMN run_id DROP NOT NULL,
    DROP CONSTRAINT textbook_jobs_status_check,
    ADD CONSTRAINT textbook_jobs_status_check CHECK (status IN
        ('queued','writing','proposed','failed','done','declined','deferred','cancelled')),
    ADD COLUMN draft jsonb,
    ADD COLUMN draft_revision bigint NOT NULL DEFAULT 0,
    ADD COLUMN workflow_request text CHECK (workflow_request IS NULL OR
        (run_id IS NULL AND status='writing' AND workflow_request IN ('start','cancel'))),
    ADD CONSTRAINT textbook_job_source CHECK (
        (run_id IS NOT NULL AND draft IS NULL AND status <> 'cancelled')
        OR (run_id IS NULL AND status NOT IN ('queued','failed')
            AND (base_version IS NOT NULL OR status='done')
            AND (status <> 'writing' OR draft IS NOT NULL)
            AND batch_runs IS NULL AND generation IS NULL AND excerpt IS NULL AND revision_requests IS NULL));

-- A committed change of scope must also wake a paused workflow. Keep only
-- the latest undelivered intent, acknowledged by matching its value.
CREATE INDEX textbook_workflow_delivery ON swartz.textbook_jobs(created_at)
    WHERE workflow_request IS NOT NULL;

ALTER TABLE swartz.approval_decisions
    ALTER COLUMN run_id DROP NOT NULL,
    ADD CONSTRAINT approval_source CHECK (run_id IS NOT NULL OR subject='textbook');
