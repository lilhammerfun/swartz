//! Durable inputs and atomic outcomes for the independent book editor. Only an
//! approved plan or a saved answer can enqueue work. Replaying the same run is safe.
use super::{append, first, learning, revision, settings};
use crate::models::{
    Error, Result,
    learning::Coverage,
    textbook::{Change, Manuscript, Proposal, Settings},
};
use serde_json::{Value, json};
use sqlx::{PgPool, types::Json};
use std::sync::Arc;
use uuid::Uuid;

/// One unit of editorial work, claimed by the application's single executor.
#[derive(sqlx::FromRow)]
pub(crate) struct Job {
    /// Idempotent operation identified by its book and source run.
    pub id: Uuid,
    /// Private manuscript targeted by this operation.
    pub book_id: Uuid,
    /// Conversation turn that supplied the question and model selection.
    pub run_id: Uuid,
    /// Project from the approved plan, rechecked at commit.
    pub project_id: Uuid,
    /// Account authorized to use project resources and model credentials.
    pub owner_id: Uuid,
}

/// Enqueue in the transaction that saves the learning decision or answer.
/// A plan approval and the completed answer from the same run share a single job.
pub(crate) async fn enqueue(tx: &mut sqlx::PgConnection, project: Uuid, run: Uuid) -> Result<bool> {
    let allowed = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM swartz.plan_revisions v
        JOIN swartz.projects p ON p.id=v.project_id AND p.deleted_at IS NULL
        JOIN swartz.threads root ON root.project_id=p.id AND root.deleted_at IS NULL
        JOIN swartz.threads t ON t.root_thread_id=root.id AND t.deleted_at IS NULL
        JOIN swartz.runs r ON r.thread_id=t.id AND r.id=$2
        WHERE v.project_id=$1 AND v.version=1)",
    )
    .bind(project)
    .bind(run)
    .fetch_one(&mut *tx)
    .await?;
    if !allowed {
        return Ok(false);
    }
    sqlx::query(
        "INSERT INTO swartz.textbooks(project_id,origin_plan) VALUES($1,1) ON CONFLICT DO NOTHING",
    )
    .bind(project)
    .execute(&mut *tx)
    .await?;
    let book = first(tx, project).await?.ok_or(Error::NotFound)?;
    let inserted = sqlx::query(
        "INSERT INTO swartz.textbook_jobs(book_id,run_id) VALUES($1,$2)
        ON CONFLICT(book_id,run_id) DO NOTHING",
    )
    .bind(book)
    .bind(run)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    Ok(inserted > 0)
}

/// A process interruption could already have incurred a model charge. Offer
/// explicit retry instead of replaying it automatically on every restart.
pub async fn interrupt(pool: &PgPool) -> Result<()> {
    sqlx::query("UPDATE swartz.textbook_jobs SET status='failed',error='execution_interrupted' WHERE status='writing'")
        .execute(pool).await?;
    Ok(())
}

/// Serialize each book through the reader's decision without blocking other books.
pub(crate) async fn claim(pool: &PgPool) -> Result<Option<Job>> {
    Ok(sqlx::query_as("WITH next AS (
        SELECT j.id,b.project_id,p.owner_id FROM swartz.textbook_jobs j
        JOIN swartz.textbooks b ON b.id=j.book_id JOIN swartz.projects p ON p.id=b.project_id
        WHERE j.status='queued' AND p.deleted_at IS NULL AND NOT EXISTS (
            SELECT FROM swartz.textbook_jobs a WHERE a.book_id=j.book_id AND a.status IN ('writing','proposed','deferred'))
        ORDER BY j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
        UPDATE swartz.textbook_jobs j SET status='writing'
        FROM next n WHERE j.id=n.id RETURNING j.id,j.book_id,j.run_id,n.project_id,n.owner_id")
        .fetch_optional(pool).await?)
}

/// The exchange is intentionally narrower than the run snapshot: no attachment
/// payloads, hidden messages, tool arguments, or unrelated notebook records.
#[derive(sqlx::FromRow)]
pub(crate) struct Source {
    /// Actual chat connection used as the default when no editor is configured.
    pub connection: Uuid,
    /// Provider-specific default model name.
    pub model: String,
    /// Root or nested conversation containing this question.
    pub thread: Uuid,
    /// Actual user prompt, including any selected passage.
    pub question: Value,
    /// Public assistant turns, including explanations before tools. Empty
    /// while the tutor has not completed the initial approval turn.
    pub answer: Vec<Value>,
    /// Committed web page results only. The service extracts public image
    /// references without passing tool transcripts to the editor.
    pub pages: Vec<String>,
    /// Only reuse web capability when enabled on this exchange.
    pub options: Json<crate::models::conversation::RunOptions>,
    /// A passage sent in this turn of an ordinary conversation, if present.
    pub textbook: Option<Json<crate::models::textbook::Selection>>,
}

/// Read material only through the source chat's live project membership.
pub(crate) async fn source(pool: &PgPool, job: &Job) -> Result<Source> {
    sqlx::query_as(
        "SELECT (r.request_snapshot->>'connectionId')::uuid AS connection,
        r.request_snapshot->>'modelId' AS model,t.id AS thread,q.native_message AS question,
        ARRAY(SELECT m.native_message FROM swartz.messages m
           WHERE m.thread_id=r.thread_id AND m.run_id=r.id AND m.kind='assistant' ORDER BY m.seq) AS answer,
        ARRAY(SELECT item->>'output' FROM jsonb_array_elements(r.activity->'tools') item
            WHERE item->>'name'='web_fetch' AND item->>'status'='completed' AND item->>'output' IS NOT NULL) AS pages,
        r.request_snapshot->'textbook' AS textbook, coalesce(r.request_snapshot->'options','{}'::jsonb) AS options
        FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        JOIN swartz.threads root ON root.id=t.root_thread_id
        JOIN swartz.messages q ON q.id=r.user_message_id
        WHERE r.id=$1 AND t.owner_id=$2 AND root.project_id=$3
        AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(job.run_id)
    .bind(job.owner_id)
    .bind(job.project_id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}

/// Input snapshot retained until the final compare-and-append.
pub(crate) struct Base {
    /// Model selection and depth as seen by the editor.
    pub settings: Settings,
    /// The exact current version and body, absent for the first draft.
    pub head: Option<(i64, Arc<Manuscript>)>,
    /// Recent withdrawal and changes, so the editor respects prior decisions.
    pub history: Vec<Value>,
    /// A few recent explanations to ground the opening or a follow-up.
    pub discussions: Vec<Value>,
}

/// Load immutable material before the external call. Previous replies only supply
/// context. The current exchange remains the source attached to changed sections.
pub(crate) async fn base(pool: &PgPool, job: &Job) -> Result<Base> {
    use crate::storage::conversations::recent_discussions;
    let mut db = pool.acquire().await?;
    let head = revision(&mut db, job.book_id, None)
        .await?
        .map(|(v, book)| (v, Arc::new(book)));
    let prefs = settings(&mut db, job.project_id).await?;
    let history = sqlx::query_scalar(
        "SELECT jsonb_build_object('version',version,'reason',reason,'undoOf',undo_of)
        FROM swartz.textbook_revisions WHERE book_id=$1 ORDER BY version DESC LIMIT 5",
    )
    .bind(job.book_id)
    .fetch_all(&mut *db)
    .await?;
    let discussions =
        recent_discussions(&mut *db, job.project_id, job.owner_id, job.run_id).await?;
    Ok(Base {
        settings: prefs,
        head,
        history,
        discussions,
    })
}

/// Apply references derived from source attribution only to a saved exchange.
/// This never advances progress, selects a focus or changes either learning document.
pub(crate) async fn finish(
    pool: &PgPool,
    job: &Job,
    base: &Base,
    change: Change,
    originals: Vec<crate::models::web::Original>,
    topics: &[Coverage],
) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, job.owner_id, job.project_id).await?;
    let succeeded:bool=sqlx::query_scalar("SELECT r.status='succeeded' FROM swartz.runs r
        JOIN swartz.threads t ON t.id=r.thread_id JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE r.id=$1 AND root.project_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
        FOR SHARE OF root,t")
        .bind(job.run_id).bind(job.project_id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    let version = base.head.as_ref().map_or(0, |(v, _)| *v);
    let current: i64 = sqlx::query_scalar(
        "SELECT coalesce(max(version),0) FROM swartz.textbook_revisions WHERE book_id=$1",
    )
    .bind(job.book_id)
    .fetch_one(&mut *tx)
    .await?;
    if current != version || settings(&mut tx, job.project_id).await? != base.settings {
        return Err(Error::Conflict("book_changed"));
    }
    super::images::save(&mut tx, job.book_id, originals).await?;
    let proposal = match change {
        Change::Local(p) => {
            append(
                &mut tx,
                job.book_id,
                version + 1,
                &p.manuscript,
                &p.reason,
                None,
            )
            .await?;
            None
        }
        Change::Review(p) => Some(Json(p)),
        Change::Unchanged => None,
    };
    let status = if proposal.is_some() {
        "proposed"
    } else {
        "done"
    };
    let changed=sqlx::query("UPDATE swartz.textbook_jobs SET status=$2,base_version=$3,proposal=$4 WHERE id=$1 AND status='writing'")
        .bind(job.id).bind(status).bind(version).bind(proposal).execute(&mut *tx).await?.rows_affected();
    if changed != 1 {
        return Err(Error::Conflict("editor_not_active"));
    }
    if succeeded && !topics.is_empty() {
        learning::record(&mut tx, job.project_id, job.run_id, topics).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// A failed edit retains the source for retry. Never persist provider error bodies.
pub(crate) async fn fail(pool: &PgPool, id: Uuid, code: &str) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.textbook_jobs SET status='failed',error=$2 WHERE id=$1 AND status='writing'",
    )
    .bind(id)
    .bind(code)
    .execute(pool)
    .await?;
    Ok(())
}

/// Version and content are read from one locked job, never from the browser.
#[derive(sqlx::FromRow)]
pub(crate) struct Pending {
    /// The source conversation for the job and common decision record.
    pub run_id: Uuid,
    /// Book authorized through the caller's locked project.
    pub book_id: Uuid,
    /// Only proposed or deferred previews can receive a decision.
    pub status: String,
    /// A review can only be applied to this exact head.
    pub base_version: Option<i64>,
    /// Content frozen by the editor for structural changes only.
    pub proposal: Option<Json<Proposal>>,
}

/// Serialize review with another decision or a retry of this job.
pub(crate) async fn pending(
    db: &mut sqlx::PgConnection,
    project: Uuid,
    id: Uuid,
) -> Result<Pending> {
    sqlx::query_as(
        "SELECT j.run_id,j.book_id,j.status,j.base_version,j.proposal FROM swartz.textbook_jobs j
         JOIN swartz.textbooks b ON b.id=j.book_id WHERE b.project_id=$1 AND j.id=$2 FOR UPDATE OF j")
        .bind(project).bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)
}

/// Apply the exact reviewed manuscript against its original edition.
pub(crate) async fn apply(db: &mut sqlx::PgConnection, project: Uuid, job: Pending) -> Result<()> {
    let Json(p) = job.proposal.ok_or(Error::NotFound)?;
    let (head, _) = revision(db, job.book_id, None)
        .await?
        .ok_or(Error::NotFound)?;
    if Some(head) != job.base_version {
        return Err(Error::VersionConflict(json!({"version":head})));
    }
    p.manuscript
        .validate(settings(db, project).await?.outline_depth)?;
    append(db, job.book_id, head + 1, &p.manuscript, &p.reason, None).await
}

/// Retain a postponed preview for a later decision. A closed job has no pending content.
pub(crate) async fn update(db: &mut sqlx::PgConnection, id: Uuid, next: &str) -> Result<()> {
    sqlx::query("UPDATE swartz.textbook_jobs SET status=$2,proposal=CASE WHEN $2='deferred' THEN proposal END,error=NULL WHERE id=$1")
        .bind(id).bind(next).execute(db).await?;
    Ok(())
}
