//! Queue edits from completed turns and process outstanding work, including older manual submissions.
use super::{append, learning, revision, settings};
use crate::models::{
    Error, Result,
    learning::Coverage,
    textbook::{Change, Generation, Manuscript, Proposal, RevisionRequest, Settings},
};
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
    /// Ordered automatic lesson turns. Older jobs use only run_id.
    pub batch_runs: Option<Vec<Uuid>>,
    /// Project of the source conversation, rechecked at commit.
    pub project_id: Uuid,
    /// Account authorized to use project resources and model credentials.
    pub owner_id: Uuid,
    /// Published version authorized by a targeted approval, retained across retries.
    pub base_version: Option<i64>,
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
    /// Automatic candidates read a complete discussion without an explicit selection.
    pub(crate) fn automatic(&self) -> bool {
        self.excerpt.is_none() && self.generation.is_none() && self.revision_requests.is_none()
    }
}

/// Admit an approved revision or an incremental lesson against a published book.
/// Only a writing commission can start a book. A lesson begun before publication
/// stays outside the automatic queue even if the first edition arrives mid-turn.
/// Explicit revisions have their own consent, independent of automatic processing.
/// Recheck membership in case the conversation moved while the model was answering.
pub(crate) async fn enqueue_turn(
    tx: &mut sqlx::PgConnection,
    project: Uuid,
    run: Uuid,
    requests: &[RevisionRequest],
) -> Result<bool> {
    let Some(book) = sqlx::query_scalar::<_, Uuid>(
        "SELECT b.id FROM swartz.projects p
        JOIN swartz.textbooks b ON b.project_id=p.id
        JOIN swartz.threads root ON root.project_id=p.id AND root.deleted_at IS NULL
        JOIN swartz.threads t ON t.root_thread_id=root.id AND t.deleted_at IS NULL
        JOIN swartz.runs r ON r.thread_id=t.id AND r.id=$2
        WHERE p.id=$1 AND p.deleted_at IS NULL AND ($3 OR (p.auto_systematize
        AND EXISTS(SELECT FROM swartz.textbook_revisions WHERE book_id=b.id AND created_at<=r.started_at)
        AND EXISTS(SELECT FROM swartz.goal_revisions WHERE project_id=p.id AND created_at<=r.started_at)
        AND EXISTS(SELECT FROM swartz.plan_revisions WHERE project_id=p.id AND created_at<=r.started_at)
        AND NOT EXISTS(SELECT FROM swartz.textbook_quotes q WHERE q.thread_id=root.id AND q.section_id IS NULL)))",
        )
        .bind(project)
        .bind(run)
        .bind(!requests.is_empty())
        .fetch_optional(&mut *tx)
        .await?
    else {
        return Ok(false);
    };
    // An absent revision brief asks the editor to evaluate the whole exchange.
    let requests = (!requests.is_empty()).then_some(Json(requests));
    // The chat transaction already holds the thread lock. Follow-ups extend the
    // same unclaimed job, even when the previous deadline passed during generation.
    if requests.is_none() {
        let (thread,departed,minutes):(Uuid,bool,i32)=sqlx::query_as(
            "SELECT t.id,coalesce(t.last_left_at>=r.started_at,false),coalesce(p.textbook_idle_minutes,u.textbook_idle_minutes)
             FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
             JOIN swartz.users u ON u.id=t.owner_id JOIN swartz.projects p ON p.id=$2 WHERE r.id=$1")
             .bind(run).bind(project).fetch_one(&mut *tx).await?;
        // A follow-up started after expiry belongs to a new discussion even if
        // the worker was busy when the previous deadline elapsed.
        sqlx::query("UPDATE swartz.textbook_jobs j SET batch_thread=NULL,ready_at=NULL
          FROM swartz.runs r WHERE r.id=$1 AND j.batch_thread=$2 AND j.status='queued' AND j.ready_at<=r.started_at")
          .bind(run).bind(thread).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO swartz.textbook_jobs AS j(book_id,run_id,review_required,batch_thread,batch_runs,ready_at)
            SELECT $1,$2,review_textbook,$3,ARRAY[$2::uuid],statement_timestamp()+make_interval(mins=>$4)
            FROM swartz.projects WHERE id=$5
            ON CONFLICT (book_id,batch_thread) WHERE status='queued' AND batch_thread IS NOT NULL
            DO UPDATE SET run_id=excluded.run_id, batch_runs=array_append(ARRAY(SELECT m.id FROM swartz.textbook_material m WHERE m.id=ANY(j.batch_runs) AND m.project_id=$5 ORDER BY m.finished_at,m.id),excluded.run_id),
                ready_at=excluded.ready_at, review_required=excluded.review_required")
            .bind(book).bind(run).bind(thread).bind(minutes).bind(project).execute(&mut *tx).await?;
        if departed {
            release(tx, thread).await?;
        }
        return Ok(true);
    }
    // The approval holds the project lock and has checked the displayed edition.
    // Pin its revision here so a queued edit cannot silently move to a later book.
    let inserted = sqlx::query(
        "INSERT INTO swartz.textbook_jobs(book_id,run_id,revision_requests,base_version,review_required)
        SELECT $1,$2,$3,(SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=$1),
               CASE WHEN auto_systematize THEN review_textbook END
        FROM swartz.projects WHERE id=$4
        ON CONFLICT DO NOTHING",
    )
    .bind(book)
    .bind(run)
    .bind(requests)
    .bind(project)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    Ok(inserted > 0)
}

/// End a discussion on navigation. A running answer joins the batch before release.
pub(crate) async fn leave(pool: &PgPool, user: Uuid, thread: Uuid) -> Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query_scalar::<_, Uuid>(
        "UPDATE swartz.threads SET last_left_at=clock_timestamp()
        WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL RETURNING id",
    )
    .bind(thread)
    .bind(user)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    if !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM swartz.runs WHERE thread_id=$1 AND status IN ('running','cancelling') AND questions='{}')")
        .bind(thread).fetch_one(&mut *tx).await? {
        release(&mut tx,thread).await?;
    } else {
        // A cancelled or failed answer may never enqueue another turn.
        sqlx::query("UPDATE swartz.textbook_jobs SET ready_at=statement_timestamp() WHERE batch_thread=$1 AND status='queued'")
            .bind(thread).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Freeze the source list so a return visit starts a separate discussion.
async fn release(tx: &mut sqlx::PgConnection, thread: Uuid) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.textbook_jobs SET ready_at=NULL,batch_thread=NULL
        WHERE batch_thread=$1 AND status='queued'",
    )
    .bind(thread)
    .execute(tx)
    .await?;
    Ok(())
}

/// The exclusive executor lock proves that no prior chat editor is still running.
/// Reclaim only unfinished batches. Committed editions, provider failures and
/// Temporal commissions retain their own terminal or workflow state.
pub async fn recover(pool: &PgPool) -> Result<()> {
    sqlx::query("UPDATE swartz.textbook_jobs SET status='queued' WHERE status='writing' AND run_id IS NOT NULL")
        .execute(pool).await?;
    Ok(())
}

/// Claim one writer per book. The last preview remains readable until the next edit commits.
pub(crate) async fn claim(pool: &PgPool) -> Result<Option<Job>> {
    // One review slot per book. Keep scoped edits separate in both directions:
    // neither replace a pending lesson nor fold an approved correction into it.
    Ok(sqlx::query_as("WITH next AS (
        SELECT j.id,b.project_id,p.owner_id FROM swartz.textbook_jobs j
        JOIN swartz.textbooks b ON b.id=j.book_id JOIN swartz.projects p ON p.id=b.project_id
        WHERE j.run_id IS NOT NULL AND j.status='queued' AND p.deleted_at IS NULL AND (j.ready_at IS NULL OR
            (j.ready_at<=statement_timestamp() AND NOT EXISTS (
               SELECT FROM swartz.runs r WHERE r.thread_id=j.batch_thread AND r.status IN ('running','cancelling') AND r.questions='{}')))
        AND NOT EXISTS (
            SELECT FROM swartz.textbook_jobs a WHERE a.book_id=j.book_id AND (a.status='writing'
               OR (a.status IN ('proposed','deferred') AND
                   (a.run_id IS NULL OR a.revision_requests IS NOT NULL OR j.revision_requests IS NOT NULL))))
        ORDER BY j.revision_requests IS NULL,j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
        UPDATE swartz.textbook_jobs j SET status='writing',batch_thread=NULL,ready_at=NULL
        FROM next n WHERE j.id=n.id RETURNING j.id,j.book_id,j.run_id,j.batch_runs,j.excerpt,j.generation,j.revision_requests,j.base_version,j.review_required,n.project_id,n.owner_id")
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
            WHERE $4 AND item->>'name' IN ('web_fetch','web_search') AND item->>'status'='completed' AND item->>'output' IS NOT NULL) AS pages,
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

/// A source is scoped exactly as it was submitted, even after its preview is rejected.
#[derive(sqlx::FromRow)]
struct Submission {
    /// A terminal job whose input has not reached a published edition.
    root: Uuid,
    /// Live runs, restricted to this project and owner.
    runs: Vec<Uuid>,
    /// An explicit selection grants access to the excerpt alone.
    excerpt: Option<String>,
}

/// Published context and original source material for one independent writing pass.
pub(crate) struct Base {
    /// Approved goal and outline at the start of the pass.
    pub learning: crate::models::learning::Learning,
    /// Model selection and depth as seen by the editor.
    pub settings: Settings,
    /// Only a published revision can supply prose, keys or the editorial guide.
    pub head: Option<(i64, Arc<Manuscript>)>,
    /// Source jobs replaced atomically by a successful new proposal or edition.
    predecessors: Vec<Uuid>,
    /// Prior complete exchanges, never selected or explicitly scoped messages.
    pub earlier: Vec<Uuid>,
    /// Selected passages from earlier submissions.
    pub excerpts: Vec<String>,
    /// Live source identities rechecked before a revision commits.
    pub sources: Vec<Uuid>,
}

/// Follow replacement links backwards only from unpublished submissions. Publication
/// closes a chain. A decline leaves it dormant until another discussion triggers work.
/// No proposal column is read, including for chains written by previous releases.
pub(crate) async fn base(pool: &PgPool, job: &Job) -> Result<Base> {
    let mut db = pool.begin().await?;
    let learning = learning::snapshot(&mut db, job.owner_id, job.project_id, false).await?;
    let settings = settings(&mut db, job.project_id).await?;
    let head = revision(&mut db, job.book_id, None)
        .await?
        .map(|(v, book)| (v, Arc::new(book)));
    if job.revision_requests.is_some()
        && !head
            .as_ref()
            .is_some_and(|(version, _)| Some(*version) == job.base_version)
    {
        return Err(Error::Conflict("revision_expired"));
    }
    // A scoped approval must not absorb unrelated, unpublished discussions or
    // supersede their reviews. Automatic editing still consolidates that backlog.
    let prior = sqlx::query_as::<_, Submission>(
        "WITH RECURSIVE inputs(root,id) AS (
           SELECT id,id FROM swartz.textbook_jobs
           WHERE $4 AND book_id=$1 AND run_id IS NOT NULL AND superseded_by IS NULL AND revision_requests IS NULL AND
             (status IN ('proposed','deferred') OR (status='declined' AND base_version IS NOT NULL)
              OR (status='failed' AND batch_runs IS NOT NULL))
           UNION ALL
           SELECT i.root,j.id FROM inputs i JOIN swartz.textbook_jobs j ON j.superseded_by=i.id
           WHERE j.book_id=$1 AND j.revision_requests IS NULL
         )
         SELECT i.root,j.excerpt,
             ARRAY(SELECT m.id FROM swartz.textbook_material m
               WHERE m.owner_id=$2 AND m.project_id=$3 AND m.id=ANY(
                 CASE WHEN j.generation IS NOT NULL THEN
                   ARRAY(SELECT jsonb_array_elements_text(j.generation->'runs')::uuid)
                 ELSE coalesce(j.batch_runs,ARRAY[j.run_id]) END)
               ORDER BY m.finished_at,m.id) AS runs
         FROM inputs i JOIN swartz.textbook_jobs j ON j.id=i.id ORDER BY j.created_at,j.id",
    )
    .bind(job.book_id)
    .bind(job.owner_id)
    .bind(job.project_id)
    .bind(job.revision_requests.is_none())
    .fetch_all(&mut *db)
    .await?;
    db.commit().await?;
    let current = job
        .generation
        .as_ref()
        .map(|g| g.runs.as_slice())
        .or(job.batch_runs.as_deref())
        .unwrap_or(std::slice::from_ref(&job.run_id));
    let mut base = Base {
        learning,
        settings,
        head,
        predecessors: vec![],
        earlier: vec![],
        excerpts: vec![],
        sources: current.to_vec(),
    };
    let mut seen: std::collections::HashSet<_> = current.iter().copied().collect();
    for input in prior {
        if !base.predecessors.contains(&input.root) {
            base.predecessors.push(input.root);
        }
        if input.runs.is_empty() {
            continue;
        }
        let full = input.excerpt.is_none();
        if let Some(text) = input.excerpt {
            base.excerpts.push(text);
        }
        for run in input.runs {
            if seen.insert(run) {
                base.sources.push(run);
            }
            if full && !current.contains(&run) && !base.earlier.contains(&run) {
                base.earlier.push(run);
            }
        }
    }
    Ok(base)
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
    append(
        db,
        book,
        version + 1,
        &p.manuscript,
        &p.reason,
        p.bump,
        p.initial_plan.as_ref(),
    )
    .await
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
    let originals = super::images::prepare(pool, job.owner_id, originals).await?;
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, job.owner_id, job.project_id).await?;
    if job.generation.is_some() || job.batch_runs.is_some() || !base.predecessors.is_empty() {
        super::generation::check(&mut tx, job.project_id, job.owner_id, &base.sources).await?;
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
    let mut chapters = 0;
    let mut revision = None;
    if let Change::Revised(mut p) = change {
        if version == 0 {
            p.goal_version = base.learning.goal.as_ref().map(|g| g.version);
            p.plan_version = base.learning.plan_version;
            if p.goal_version.is_some() {
                p.initial_goal = None;
            }
            if p.goal_version.is_none()
                && p.initial_goal
                    .as_deref()
                    .is_none_or(|s| s.trim().is_empty())
            {
                return Err(Error::Invalid("invalid_book_edit"));
            }
        }
        if !base_is_current(&mut tx, job.project_id, job.book_id, version, &p).await? {
            return Err(Error::Conflict(if job.revision_requests.is_some() {
                "revision_expired"
            } else {
                "book_changed"
            }));
        }
        // Keep the original inputs reachable until this replacement is published.
        // A failed pass never invalidates a review or consumes its sources.
        sqlx::query("UPDATE swartz.textbook_jobs SET status=CASE WHEN status='declined' THEN status ELSE 'done' END,
            error=NULL,proposal=NULL,superseded_by=$2 WHERE id=ANY($1) AND book_id=$3
            AND status IN ('proposed','deferred','declined','failed') AND superseded_by IS NULL")
            .bind(&base.predecessors).bind(job.id).bind(job.book_id).execute(&mut *tx).await?;
        let previous = base
            .head
            .as_ref()
            .map(|(_, m)| {
                m.sections
                    .iter()
                    .filter(|s| s.level == 1)
                    .map(|s| s.id)
                    .collect::<std::collections::HashSet<_>>()
            })
            .unwrap_or_default();
        chapters = p
            .manuscript
            .sections
            .iter()
            .filter(|s| s.level == 1 && !previous.contains(&s.id))
            .count();
        super::images::save(&mut tx, job.book_id, originals).await?;
        changed_base = Some(version);
        revision = Some(*p);
    }
    complete(
        &mut tx,
        job.id,
        job.project_id,
        job.book_id,
        changed_base,
        job.review_required.unwrap_or(version > 0),
        revision,
    )
    .await?;
    if succeeded && !topics.is_empty() {
        learning::record(&mut tx, job.project_id, job.run_id, topics).await?;
    }
    tx.commit().await?;
    metrics::counter!("swartz_textbook_chapters_created_total").increment(chapters as u64);
    Ok(())
}

/// Hand over one finished manuscript while holding the project lock. Direct
/// publication and pending review are mutually exclusive. Drop the private
/// working copy in this transaction so no second version of the preview survives.
pub(super) async fn complete(
    db: &mut sqlx::PgConnection,
    id: Uuid,
    project: Uuid,
    book: Uuid,
    base: Option<i64>,
    review: bool,
    mut revision: Option<Proposal>,
) -> Result<()> {
    if let Some(p) = &mut revision {
        if review {
            p.proposed_at = Some(chrono::Utc::now());
        } else {
            publish(
                db,
                project,
                book,
                base.ok_or(Error::Conflict("book_changed"))?,
                p,
            )
            .await?;
            revision = None;
        }
    }
    let status = if revision.is_some() {
        "proposed"
    } else {
        "done"
    };
    let changed = sqlx::query(
        "UPDATE swartz.textbook_jobs SET status=$2,base_version=$3,proposal=$4,draft=NULL,workflow_request=NULL,
         draft_finished_at=CASE WHEN run_id IS NULL THEN clock_timestamp() END
         WHERE id=$1 AND status='writing'",
    )
    .bind(id)
    .bind(status)
    .bind(base)
    .bind(revision.map(Json))
    .execute(db)
    .await?
    .rows_affected();
    if changed != 1 {
        return Err(Error::Conflict("editor_not_active"));
    }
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
    /// Only discussion edits can refer to a source exchange.
    pub run_id: Option<Uuid>,
    /// Book authorized through the caller's locked project.
    pub book_id: Uuid,
    /// Only proposed or deferred previews can receive a decision.
    pub status: String,
    /// An expired local approval cannot be retried against a newer edition.
    pub error: Option<String>,
    /// Automatic batches may be included in an ongoing editorial pass.
    pub batch: bool,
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
        "SELECT j.run_id,j.book_id,j.status,j.error,j.batch_runs IS NOT NULL AS batch,j.base_version,j.proposal FROM swartz.textbook_jobs j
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
