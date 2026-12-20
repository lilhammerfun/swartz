-- A project-wide first edition captures the exact set of live exchanges at confirmation.
-- The existing run reference selects the default model, never the scope of this job.
ALTER TABLE swartz.textbook_jobs ADD COLUMN generation jsonb;
DROP INDEX swartz.textbook_source;
CREATE UNIQUE INDEX textbook_source ON swartz.textbook_jobs
    (book_id, run_id, coalesce(md5(excerpt), '')) WHERE generation IS NULL;

CREATE VIEW swartz.textbook_material AS
SELECT r.id, t.owner_id, root.project_id, r.finished_at, t.id AS thread_id
FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
WHERE r.status='succeeded' AND r.result_message_id IS NOT NULL
  AND t.deleted_at IS NULL AND root.deleted_at IS NULL;

-- Resolve previously independent outlines once. Keep every old plan, body, quote
-- and progress record. New active nodes use the published section identities.
WITH heads AS (
    SELECT DISTINCT ON (b.id) b.project_id, r.manuscript
    FROM swartz.textbooks b JOIN swartz.textbook_revisions r ON r.book_id=b.id
    ORDER BY b.id,r.version DESC
), outlines AS (
    SELECT h.project_id, jsonb_agg(jsonb_build_object(
        'id',s->'id','depth',(s->>'level')::int-1,'title',s->'title','markdown','')
        ORDER BY ord) nodes
    FROM heads h CROSS JOIN LATERAL jsonb_array_elements(h.manuscript->'sections') WITH ORDINALITY AS sections(s,ord)
    GROUP BY h.project_id
), added AS (
    INSERT INTO swartz.plan_revisions(project_id,version,plan)
    SELECT o.project_id,coalesce(p.version,0)+1,jsonb_build_object('overview','','nodes',o.nodes)
    FROM outlines o LEFT JOIN LATERAL (
        SELECT version FROM swartz.plan_revisions WHERE project_id=o.project_id ORDER BY version DESC LIMIT 1
    ) p ON true RETURNING project_id,plan
), registered AS (
    INSERT INTO swartz.learning_nodes(project_id,id)
    SELECT project_id,(n->>'id')::uuid FROM added, jsonb_array_elements(plan->'nodes') n
    ON CONFLICT DO NOTHING
), cleared AS (
    UPDATE swartz.projects p SET focus_id=NULL FROM added a
    WHERE p.id=a.project_id AND p.focus_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(a.plan->'nodes') n WHERE (n->>'id')::uuid=p.focus_id
    ) RETURNING p.id
)
INSERT INTO swartz.study_events(project_id,kind) SELECT id,'focus' FROM cleared;
