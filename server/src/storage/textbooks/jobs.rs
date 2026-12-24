//! Serialize project, answer, selection and direct revision work for one private textbook.
use super::{append, first, learning, revision, settings};
use crate::models::{
    Error, Result,
    learning::{Coverage, Impact},
    textbook::{Change, Generation, Manuscript, Proposal, RevisionRequest, Settings},
};
use serde_json::Value;
use sqlx::{PgPool, types::Json};
use std::sync::Arc;
use uuid::Uuid;

/// One unit of editorial work, claimed by the application's single executor.
#[derive(sqlx::FromRow)]
pub(crate) struct Job {
    /// One operation per book, source run and distinct selection.
    pub id: Uuid,
    /// Private manuscript targeted by this operation.
    pub book_id: Uuid,
    /// Conversation turn that supplied the question and model selection.
    pub run_id: Uuid,
    /// Project of the source conversation, rechecked at commit.
    pub project_id: Uuid,
    /// Account authorized to use project resources and model credentials.
    pub owner_id: Uuid,
    /// Policy at submission. Legacy work without a choice reviews every edit after edition one.
    pub review_required: Option<bool>,
    /// Confirmed project-wide work. A single-answer job has no generation snapshot.
    pub generation: Option<Json<Generation>>,
    /// Verified text selected by the reader for a single-answer job.
    pub excerpt: Option<String>,
    /// Explicit edits replace automatic extraction for this turn. Never contains the run history.
    pub revision_requests: Option<Json<Vec<RevisionRequest>>>,
}

impl Job {
    /// Automatic candidates read one complete exchange without an explicit selection.
    pub(crate) fn automatic(&self) -> bool {
        self.excerpt.is_none() && self.generation.is_none() && self.revision_requests.is_none()
    }
}

/// Each job derives its input from exactly one source.
pub(super) enum Material<'a> {
    /// Evaluate the completed answer under the project's automatic setting.
    Automatic,
    /// Extract only the answer text that the reader selected.
    Selection(&'a str),
    /// Extract material from a confirmed set of project exchanges.
    Project(&'a Generation),
    /// Give the author a self-contained brief without a second extraction.
    Revision(&'a [RevisionRequest]),
}

/// Resolve exactly the visible messages of one answer. An intervening ask_user
/// can split a single run into several answers with different action bars.
pub(crate) async fn systematize(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    messages: &[Uuid],
    passages: Option<&[String]>,
) -> Result<bool> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    let rows: Vec<(Uuid, Uuid, Value)> = sqlx::query_as(
        "SELECT m.id,r.id,m.native_message FROM swartz.messages m
         JOIN swartz.runs r ON r.id=m.run_id AND r.thread_id=m.thread_id
         JOIN swartz.threads t ON t.id=m.thread_id
         JOIN swartz.threads root ON root.id=t.root_thread_id
         WHERE m.id=ANY($1) AND t.owner_id=$2 AND root.project_id=$3
         AND t.deleted_at IS NULL AND root.deleted_at IS NULL
         AND m.kind='assistant' AND r.status='succeeded' ORDER BY m.seq FOR SHARE OF root,t",
    )
    .bind(messages)
    .bind(user)
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    let run = rows.first().ok_or(Error::NotFound)?.1;
    if rows.iter().any(|row| row.1 != run)
        || rows.iter().map(|row| row.0).ne(messages.iter().copied())
    {
        return Err(Error::NotFound);
    }
    let mut text =
        crate::storage::conversations::answer_text(rows.into_iter().map(|row| row.2).collect())?;
    if let Some(passages) = passages
        && !crate::models::conversation::covers_answer(&text, passages)?
    {
        text = passages.join("\n\n");
    }
    if text.trim().is_empty() {
        return Err(Error::Invalid("invalid_passage"));
    }
    let queued = insert(&mut tx, project, run, Material::Selection(&text)).await?;
    tx.commit().await?;
    Ok(queued)
}

/// Admit at most one job with the answer. An explicit request supersedes automatic
/// extraction, even when automatic processing is disabled. Check project membership
/// again in case the conversation moved while the model was answering.
pub(crate) async fn enqueue_turn(
    tx: &mut sqlx::PgConnection,
    project: Uuid,
    run: Uuid,
    requests: &[RevisionRequest],
) -> Result<bool> {
    if !sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM swartz.projects p
        JOIN swartz.threads root ON root.project_id=p.id AND root.deleted_at IS NULL
        JOIN swartz.threads t ON t.root_thread_id=root.id AND t.deleted_at IS NULL
        JOIN swartz.runs r ON r.thread_id=t.id AND r.id=$2
        WHERE p.id=$1 AND p.deleted_at IS NULL AND ($3 OR (p.auto_systematize
        AND NOT EXISTS(SELECT FROM swartz.textbook_quotes q WHERE q.thread_id=root.id AND q.section_id IS NULL))))",
        )
        .bind(project)
        .bind(run)
        .bind(!requests.is_empty())
        .fetch_one(&mut *tx)
        .await?
    {
        return Ok(false);
    }
    let material = if requests.is_empty() {
        Material::Automatic
    } else {
        Material::Revision(requests)
    };
    insert(tx, project, run, material).await
}

/// Use the existing serial queue and source uniqueness constraint for every entry point.
pub(super) async fn insert(
    tx: &mut sqlx::PgConnection,
    project: Uuid,
    run: Uuid,
    material: Material<'_>,
) -> Result<bool> {
    let (excerpt, generation, requests) = match material {
        Material::Automatic => (None, None, None),
        Material::Selection(text) => (Some(text), None, None),
        Material::Project(generation) => (None, Some(generation), None),
        Material::Revision(requests) => (None, None, Some(requests)),
    };
    sqlx::query("INSERT INTO swartz.textbooks(project_id) VALUES($1) ON CONFLICT DO NOTHING")
        .bind(project)
        .execute(&mut *tx)
        .await?;
    let book = first(tx, project).await?.ok_or(Error::NotFound)?;
    let inserted = sqlx::query(
        "INSERT INTO swartz.textbook_jobs(book_id,run_id,excerpt,generation,revision_requests,review_required)
        SELECT $1,$2,$3,$4,$5,CASE WHEN auto_systematize THEN review_textbook END
        FROM swartz.projects WHERE id=$6
        ON CONFLICT DO NOTHING",
    )
    .bind(book)
    .bind(run)
    .bind(excerpt)
    .bind(generation.map(Json))
    .bind(requests.map(Json))
    .bind(project)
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

/// Claim one writer per book. The last preview remains readable until the next edit commits.
pub(crate) async fn claim(pool: &PgPool) -> Result<Option<Job>> {
    Ok(sqlx::query_as("WITH next AS (
        SELECT j.id,b.project_id,p.owner_id FROM swartz.textbook_jobs j
        JOIN swartz.textbooks b ON b.id=j.book_id JOIN swartz.projects p ON p.id=b.project_id
        WHERE j.status='queued' AND p.deleted_at IS NULL AND NOT EXISTS (
            SELECT FROM swartz.textbook_jobs a WHERE a.book_id=j.book_id AND a.status='writing')
        ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
        UPDATE swartz.textbook_jobs j SET status='writing'
        FROM next n WHERE j.id=n.id RETURNING j.id,j.book_id,j.run_id,j.excerpt,j.generation,j.revision_requests,j.review_required,n.project_id,n.owner_id")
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
    /// Committed web page results only. The service extracts public image
    /// references without passing tool transcripts to the editor.
    pub pages: Vec<String>,
    /// Only reuse web capability when enabled on this exchange.
    pub options: Json<crate::models::conversation::RunOptions>,
    /// A passage sent in this turn of an ordinary conversation, if present.
    pub textbook: Option<Json<crate::models::textbook::Selection>>,
}

/// Recheck the chat's project membership. Direct edits may use model settings and
/// an explicitly quoted book passage, but receive no raw messages or tool output.
pub(crate) async fn source(pool: &PgPool, job: &Job) -> Result<Source> {
    sqlx::query_as(
        "SELECT (r.request_snapshot->>'connectionId')::uuid AS connection,
        r.request_snapshot->>'modelId' AS model,t.id AS thread,
        ARRAY(SELECT item->>'output' FROM jsonb_array_elements(r.activity->'tools') item
            WHERE $4 AND item->>'name'='web_fetch' AND item->>'status'='completed' AND item->>'output' IS NOT NULL) AS pages,
        r.request_snapshot->'textbook' AS textbook, coalesce(r.request_snapshot->'options','{}'::jsonb) AS options
        FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE r.id=$1 AND t.owner_id=$2 AND root.project_id=$3
        AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(job.run_id)
    .bind(job.owner_id)
    .bind(job.project_id)
    .bind(job.revision_requests.is_none() && job.generation.is_none())
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}

/// Outstanding review metadata stays on the publication side of the handoff.
/// Only the effective manuscript needs to go back to the author.
struct PendingReview {
    /// Exact job being extended, invalidated atomically on replacement.
    id: Uuid,
    /// Notes describing the still unapproved work.
    reason: String,
    /// Consequences for the reviewer, including moved or removed content.
    impact: String,
}

/// Input snapshot retained until the final compare-and-append.
pub(crate) struct Base {
    /// Goal and outline used by the writer, including any pre-book revisions.
    pub learning: crate::models::learning::Learning,
    /// Model selection and depth as seen by the editor.
    pub settings: Settings,
    /// Published version and effective body. Version zero denotes an unpublished draft.
    pub head: Option<(i64, Arc<Manuscript>)>,
    /// A cumulative draft awaiting a decision, absent for an ordinary published base.
    draft: Option<PendingReview>,
    /// Proposed goal carried through edits until the first publication.
    pub initial_goal: Option<String>,
}

/// Read the approved context and the latest draft under the same short project lock.
/// The writer then releases all locks before requesting model output.
pub(crate) async fn base(pool: &PgPool, job: &Job) -> Result<Base> {
    let mut db = pool.begin().await?;
    let learning = learning::snapshot(&mut db, job.owner_id, job.project_id, false).await?;
    let prefs = settings(&mut db, job.project_id).await?;
    let preview: Option<(Uuid, i64, Json<Proposal>)> = sqlx::query_as(
        "SELECT id,base_version,proposal FROM swartz.textbook_jobs
         WHERE book_id=$1 AND status IN ('proposed','deferred')",
    )
    .bind(job.book_id)
    .fetch_optional(&mut *db)
    .await?;
    let mut draft = None;
    let mut initial_goal = None;
    let head = if let Some((id, version, Json(p))) = preview {
        if !base_is_current(&mut db, job.project_id, job.book_id, version, &p).await? {
            return Err(Error::Conflict("book_changed"));
        }
        draft = Some(PendingReview {
            id,
            reason: p.reason,
            impact: p.impact,
        });
        initial_goal = p.initial_goal;
        Some((version, Arc::new(p.manuscript)))
    } else {
        revision(&mut db, job.book_id, None)
            .await?
            .map(|(v, book)| (v, Arc::new(book)))
    };
    db.commit().await?;
    Ok(Base {
        learning,
        settings: prefs,
        head,
        draft,
        initial_goal,
    })
}

/// Before edition one, the goal and outline can advance independently in chat.
/// After publication any approved change to either advances the book itself.
pub(super) async fn base_is_current(
    db: &mut sqlx::PgConnection,
    project: Uuid,
    book: Uuid,
    version: i64,
    proposal: &Proposal,
) -> Result<bool> {
    let current: i64 = sqlx::query_scalar(
        "SELECT coalesce(max(version),0) FROM swartz.textbook_revisions WHERE book_id=$1",
    )
    .bind(book)
    .fetch_one(&mut *db)
    .await?;
    Ok(version == current
        && (version != 0
            || (super::goals::latest(db, project).await?.map(|g| g.version)
                == proposal.goal_version
                && learning::latest(db, project).await?.map(|(v, _)| v) == proposal.plan_version)))
}

/// Direct publication and explicit approval commit exactly the same set of documents.
async fn publish(
    db: &mut sqlx::PgConnection,
    project: Uuid,
    book: Uuid,
    version: i64,
    p: &Proposal,
) -> Result<()> {
    if version == 0 && p.goal_version.is_none() {
        let goal = p
            .initial_goal
            .as_deref()
            .ok_or(Error::Invalid("invalid_book_edit"))?;
        super::goals::append(db, project, None, goal).await?;
    }
    append(db, book, version + 1, &p.manuscript, &p.reason, p.bump).await
}

/// Keep the last review intact on no-op or failure. Replace it and expire its
/// decision ID in a single transaction, even when the reader previously deferred.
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
    if let Some(generation) = &job.generation {
        super::generation::check(&mut tx, job.project_id, job.owner_id, generation).await?;
    }
    let succeeded:bool=sqlx::query_scalar("SELECT r.status='succeeded' FROM swartz.runs r
        JOIN swartz.threads t ON t.id=r.thread_id JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE r.id=$1 AND root.project_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
        FOR SHARE OF root,t")
        .bind(job.run_id).bind(job.project_id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    let version = base.head.as_ref().map_or(0, |(v, _)| *v);
    let prefs = settings(&mut tx, job.project_id).await?;
    if prefs.author_model != base.settings.author_model
        || prefs.author_connection != base.settings.author_connection
        || prefs.outline_depth != base.settings.outline_depth
    {
        return Err(Error::Conflict("book_changed"));
    }
    let mut changed_base = None;
    let mut proposal = None;
    if let Change::Revised(mut p) = change {
        if version == 0 {
            p.goal_version = base.learning.goal.as_ref().map(|g| g.version);
            p.plan_version = base.learning.plan_version;
            p.initial_goal = if p.goal_version.is_some() {
                None
            } else {
                base.initial_goal.clone().or(p.initial_goal)
            };
            if p.goal_version.is_none()
                && p.initial_goal
                    .as_deref()
                    .is_none_or(|s| s.trim().is_empty())
            {
                return Err(Error::Invalid("invalid_book_edit"));
            }
        }
        if !base_is_current(&mut tx, job.project_id, job.book_id, version, &p).await? {
            return Err(Error::Conflict("book_changed"));
        }
        let mut reverted = false;
        if let Some(pending) = &base.draft {
            // Keep the reviewer's record of earlier edits without making the author
            // imitate or summarize conversations from previous writing sessions.
            for (prior, current) in [
                (&pending.reason, &mut p.reason),
                (&pending.impact, &mut p.impact),
            ] {
                if !prior.is_empty() && prior != current {
                    if !current.is_empty() {
                        current.insert_str(0, "\n\n");
                    }
                    current.insert_str(0, prior);
                }
            }
            // A later prose-only edit must retain a pending change to the outline.
            if let Some((_, published)) = revision(&mut tx, job.book_id, None).await? {
                p.bump = Impact::of(false, published.plan(None) != p.manuscript.plan(None));
                reverted = published.same_content(&p.manuscript);
            }
            let replaced = sqlx::query(
                "UPDATE swartz.textbook_jobs SET status='done',proposal=NULL,superseded_by=$2
                WHERE id=$1 AND status IN ('proposed','deferred')",
            )
            .bind(pending.id)
            .bind(job.id)
            .execute(&mut *tx)
            .await?;
            if replaced.rows_affected() != 1 {
                return Err(Error::Conflict("book_changed"));
            }
        }
        if !reverted {
            super::images::save(&mut tx, job.book_id, originals).await?;
            changed_base = Some(version);
            // Switching to direct publication never silently accepts an outstanding preview.
            if job.review_required.unwrap_or(version > 0) || base.draft.is_some() {
                proposal = Some(Json(p));
            } else {
                publish(&mut tx, job.project_id, job.book_id, version, &p).await?;
            }
        }
    }
    let status = if proposal.is_some() {
        "proposed"
    } else {
        "done"
    };
    let changed=sqlx::query("UPDATE swartz.textbook_jobs SET status=$2,base_version=$3,proposal=$4 WHERE id=$1 AND status='writing'")
        .bind(job.id).bind(status).bind(changed_base).bind(proposal).execute(&mut *tx).await?.rows_affected();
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
    /// Complete preview for a pending or deferred review, absent after a decision.
    pub proposal: Option<Json<Proposal>>,
}

/// The project lock orders this check with the writer's input snapshot. A job claimed
/// after the check reads the decided state. An active writer can finish without a paid replay.
pub(crate) async fn writing(db: &mut sqlx::PgConnection, book: Uuid) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT FROM swartz.textbook_jobs WHERE book_id=$1 AND status='writing')",
    )
    .bind(book)
    .fetch_one(db)
    .await?)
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
    let head = job.base_version.ok_or(Error::NotFound)?;
    if !base_is_current(db, project, job.book_id, head, &p).await? {
        return Err(Error::Conflict("book_changed"));
    }
    p.manuscript
        .validate(settings(db, project).await?.outline_depth)?;
    publish(db, project, job.book_id, head, &p).await
}

/// Retain a postponed preview for a later decision. A closed job has no pending content.
pub(crate) async fn update(db: &mut sqlx::PgConnection, id: Uuid, next: &str) -> Result<()> {
    sqlx::query("UPDATE swartz.textbook_jobs SET status=$2,proposal=CASE WHEN $2='deferred' THEN proposal END,error=NULL WHERE id=$1")
        .bind(id).bind(next).execute(db).await?;
    Ok(())
}
