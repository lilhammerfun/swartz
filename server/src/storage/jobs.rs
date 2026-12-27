//! Read project background work from its owning queues. Both the workspace
//! and the chat tool use the same owner check, job identities and live states.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// The workspace needs every open job in queue order. Chat can also inspect
/// bounded pages of past results, without loading proposals or source material.
pub(crate) enum View<'a> {
    Workspace,
    History {
        /// Native queue status, or all states when absent.
        status: Option<&'a str>,
        /// Submission source, or all types when absent.
        source: Option<&'a str>,
        /// Requested rows including one lookahead to detect another page.
        limit: i64,
        /// Number of matching jobs already read.
        offset: i64,
    },
}

/// Read job rows and the reader's published heading in one snapshot. A completed
/// job can be a no-op or part of a later draft. Only publication yields an edition.
pub(crate) async fn list(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    view: View<'_>,
) -> Result<Value> {
    let (history, status, source, limit, offset) = match view {
        View::Workspace => (false, None, None, None, 0),
        View::History {
            status,
            source,
            limit,
            offset,
        } => (true, status, source, Some(limit), offset),
    };
    sqlx::query_scalar(
        "WITH owned AS (
           SELECT b.id AS book_id
           FROM swartz.projects p LEFT JOIN swartz.textbooks b ON b.project_id=p.id
           WHERE p.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL
         ), work AS (
           SELECT j.id,j.book_id,j.status,j.error,j.ready_at,j.created_at,j.base_version,j.revision_requests,j.superseded_by,j.review_required,
                  CASE WHEN j.generation IS NOT NULL THEN 'project'
                       WHEN j.revision_requests IS NOT NULL THEN 'revision'
                       WHEN j.excerpt IS NOT NULL THEN 'selection'
                       ELSE 'automatic' END AS source
           FROM swartz.textbook_jobs j JOIN owned USING (book_id)
           WHERE ($3 OR j.status NOT IN ('done','declined'))
             AND ($4::text IS NULL OR j.status=$4)
         ), page AS (
           SELECT * FROM work WHERE $5::text IS NULL OR source=$5
           ORDER BY status IN ('done','declined'),
                    CASE WHEN $3 THEN created_at END DESC, created_at, id
           LIMIT $6 OFFSET $7
         )
         SELECT jsonb_build_object(
           'version',r.version,'title',r.title,'edition',r.edition,'publishedAt',r.created_at,
           'jobs',coalesce((
             SELECT jsonb_agg(jsonb_build_object(
               'id',j.id,'status',j.status,'createdAt',j.created_at,'source',j.source)
               || CASE WHEN j.status='queued' AND j.ready_at>statement_timestamp() THEN jsonb_build_object('readyAt',j.ready_at) ELSE '{}'::jsonb END
               || CASE WHEN NOT $3 AND j.status='failed' THEN jsonb_build_object('error',j.error)
                       ELSE '{}'::jsonb END
               || coalesce((SELECT jsonb_build_object('usage',jsonb_build_object('total',sum(total_tokens),'partial',bool_or(total_tokens IS NULL)))
                   FROM swartz.model_usage WHERE owner_id=$2 AND task_id=j.id HAVING count(*)>0),'{}'::jsonb)
               || CASE WHEN $3 THEN jsonb_strip_nulls(jsonb_build_object(
                 'title', (SELECT left(string_agg(concat_ws(' — ',item->>'target',item->>'change'),
                                                  E'\\n' ORDER BY n),240)
                           FROM jsonb_array_elements(j.revision_requests) WITH ORDINALITY AS x(item,n)),
                 'result', CASE WHEN j.status='done' THEN
                   CASE WHEN j.superseded_by IS NOT NULL THEN jsonb_build_object('supersededBy',j.superseded_by)
                   WHEN j.source='project' OR (NOT j.review_required AND j.base_version IS NOT NULL) OR EXISTS (
                     SELECT FROM swartz.approval_decisions d
                     WHERE d.request_id=j.id AND d.subject='textbook' AND d.decision='approve'
                   ) THEN (SELECT jsonb_build_object('edition',v.edition)
                           FROM swartz.textbook_revisions v
                           WHERE v.book_id=j.book_id AND v.version=j.base_version+1)
                   WHEN j.source='revision' THEN jsonb_build_object('unchanged',true)
                   END
                 END
               )) ELSE '{}'::jsonb END)
             FROM page j
           ), '[]'))
         FROM owned LEFT JOIN LATERAL (
           SELECT version,manuscript->>'title' AS title,edition,created_at FROM swartz.textbook_revisions
           WHERE book_id=owned.book_id ORDER BY version DESC LIMIT 1
         ) r ON true",
    )
    .bind(project)
    .bind(user)
    .bind(history)
    .bind(status)
    .bind(source)
    .bind(limit)
    .bind(offset)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}
