//! One durable working copy per active book. The writing row reserves the
//! existing editor slot and delivers the workflow start after commit. No
//! transaction spans a provider request or a Temporal RPC.
use super::{first, goals, images, jobs, learning, revision, settings};
use crate::models::{
    Error, Result,
    drafting::{Audience, Author, Delivery, Draft, Saved, Step, Workload},
    learning::Plan,
    web::Original,
};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// The scope authorized by a library request or the plan decision transaction.
pub(crate) struct Scope {
    /// First title approved in chat. Otherwise the planner names the manuscript.
    pub initial_title: Option<String>,
    /// Chat can carry a newer staged profile. Standalone requests read it under the project lock.
    pub audience: Option<Audience>,
    /// Zero before edition one. A plan approval already locked and checked the edition.
    pub version: Option<i64>,
    /// Project plan revision, starting at one.
    pub plan: i64,
    /// Optional objective revision, absent before the first goal.
    pub goal: Option<i64>,
}

/// Only the latest unsuperseded working copy can supply paid work to a new
/// commission. Admission holds the lock until the replacement is committed.
async fn stopped(db: &mut PgConnection, book: Uuid) -> Result<Option<(Uuid, i64, Json<Saved>)>> {
    Ok(sqlx::query_as(
        "SELECT id,base_version,draft FROM swartz.textbook_jobs WHERE book_id=$1 AND status='cancelled'
         AND draft IS NOT NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    )
    .bind(book)
    .fetch_optional(db)
    .await?)
}

/// Project the approved or proposed outline onto existing prose without
/// creating a book, reserving a worker or dispatching a model request.
pub(crate) async fn preview(
    db: &mut PgConnection,
    project: Uuid,
    outline: &Plan,
    plan: i64,
    goal: Option<i64>,
    author: Author,
) -> Result<Workload> {
    let (published, copy) = match first(db, project).await? {
        None => (None, None),
        Some(book) => (
            revision(db, book, None).await?,
            stopped(db, book)
                .await?
                .map(|(_, base, saved)| (base, saved.0)),
        ),
    };
    let existing = published.is_some();
    let resumed = copy.is_some();
    let draft = Draft::begin(outline, plan, goal, published, copy, author)?;
    Ok(draft.workload(existing, resumed))
}

/// Called within the locked learning decision or a standalone, owner-checked
/// transaction. A review must be decided before a new draft can replace it.
pub(crate) async fn reserve(
    db: &mut PgConnection,
    project: Uuid,
    author: Author,
    expected: Scope,
) -> Result<Uuid> {
    let prefs = settings(db, project).await?;
    if prefs.author_connection.is_some()
        && (prefs.author_connection != Some(author.connection_id)
            || prefs.author_model.as_deref() != Some(&author.model_id))
    {
        return Err(Error::Conflict("book_changed"));
    }
    let (plan, outline) = learning::latest(db, project)
        .await?
        .ok_or(Error::Invalid("plan_required"))?;
    let goal = goals::latest(db, project).await?.map(|g| g.version);
    sqlx::query("INSERT INTO swartz.textbooks(project_id) VALUES($1) ON CONFLICT DO NOTHING")
        .bind(project)
        .execute(&mut *db)
        .await?;
    let book = first(db, project).await?.ok_or(Error::NotFound)?;
    let published = revision(db, book, None).await?;
    let version = published.as_ref().map_or(0, |(version, _)| *version);
    if expected.plan != plan
        || expected.goal != goal
        || expected.version.is_some_and(|v| v != version)
    {
        return Err(Error::Conflict("book_changed"));
    }
    if sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT FROM swartz.textbook_jobs
        WHERE book_id=$1 AND status IN ('writing','proposed','deferred'))",
    )
    .bind(book)
    .fetch_one(&mut *db)
    .await?
    {
        return Err(Error::Conflict("draft_updating"));
    }
    let (previous, copy) = stopped(db, book)
        .await?
        .map(|(id, base, copy)| (id, (base, copy.0)))
        .unzip();
    let mut draft = Draft::begin(&outline, plan, goal, published, copy, author)?;
    let work = draft.workload(version > 0, previous.is_some());
    // A resumed manuscript keeps the reader it was already designed for.
    if draft.audience.is_none() {
        draft.audience = Some(match expected.audience {
            Some(profile) => profile,
            None => {
                sqlx::query_as(
                    "SELECT u.learner_profile AS personal, p.background AS project
                 FROM swartz.projects p JOIN swartz.users u ON u.id=p.owner_id WHERE p.id=$1",
                )
                .bind(project)
                .fetch_one(&mut *db)
                .await?
            }
        });
    }
    if let Some(title) = expected.initial_title {
        draft.book.title = title;
    }
    if draft
        .book
        .sections
        .iter()
        .any(|s| s.level > prefs.outline_depth)
    {
        return Err(Error::Invalid("invalid_outline_depth"));
    }
    if previous.is_none() && !draft.author.adapt && work.sections == 0 {
        return Err(Error::Conflict("book_complete"));
    }
    // A claim by the discussion editor can race the reservation. PostgreSQL
    // chooses the single writer even when both started from an idle snapshot.
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO swartz.textbook_jobs(book_id,status,base_version,review_required,draft,workflow_request,
           draft_kind,draft_sections,draft_research)
         VALUES($1,'writing',$2,$3,$4,'start',$5,$6,$7)
         ON CONFLICT (book_id) WHERE status='writing' DO NOTHING RETURNING id",
    )
    .bind(book)
    .bind(version)
    .bind(draft.author.requires_review(prefs.review_textbook, version > 0))
    .bind(Json(draft))
    .bind(work.kind)
    .bind(work.sections)
    .bind(work.research)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::Conflict("draft_updating"))?;
    if let Some(old) = previous {
        sqlx::query("UPDATE swartz.textbook_jobs SET draft=NULL,superseded_by=$2 WHERE id=$1")
            .bind(old)
            .bind(id)
            .execute(db)
            .await?;
    }
    Ok(id)
}

/// A paused or failed workflow is waiting for a signal and cannot discover a
/// deleted project or superseded course by inspecting the next writing step.
/// Deliver a stop after commit, retaining the current paid result if in flight.
pub(crate) async fn request_stop(db: &mut PgConnection, project: Uuid) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.textbook_jobs j SET workflow_request='cancel'
         FROM swartz.textbooks b WHERE j.book_id=b.id AND b.project_id=$1
         AND j.run_id IS NULL AND j.status='writing'",
    )
    .bind(project)
    .execute(db)
    .await?;
    Ok(())
}

/// A later learning decision or rename also makes a review inapplicable.
/// Keep its completed manuscript for the next explicit commission.
pub(super) async fn retire(db: &mut PgConnection, project: Uuid) -> Result<()> {
    request_stop(db, project).await?;
    sqlx::query(
        "UPDATE swartz.textbook_jobs j SET status='cancelled', draft=j.proposal, proposal=NULL
         FROM swartz.textbooks b WHERE j.book_id=b.id AND b.project_id=$1 AND j.run_id IS NULL
         AND j.status IN ('proposed','deferred')",
    )
    .bind(project)
    .execute(db)
    .await?;
    Ok(())
}

/// Read committed, undelivered requests. Concurrent relays use the same
/// workflow ID. A crashed relay holds neither a lease nor a database lock.
pub(crate) async fn undelivered(pool: &PgPool) -> Result<Vec<(Uuid, Delivery)>> {
    Ok(sqlx::query_as(
        "SELECT id,workflow_request FROM swartz.textbook_jobs
        WHERE workflow_request IS NOT NULL ORDER BY created_at LIMIT 100",
    )
    .fetch_all(pool)
    .await?)
}

/// A late acknowledgement of a start cannot clear a pending stop.
pub(crate) async fn delivered(pool: &PgPool, id: Uuid, request: Delivery) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.textbook_jobs SET workflow_request=NULL
        WHERE id=$1 AND workflow_request=$2",
    )
    .bind(id)
    .bind(request)
    .execute(pool)
    .await?;
    Ok(())
}

/// A commission can be cancelled while the worker is still offline. If the
/// delivery acknowledgement wins the race, use the normal workflow signal.
pub(crate) async fn withdraw(pool: &PgPool, id: Uuid) -> Result<bool> {
    Ok(sqlx::query(
        "UPDATE swartz.textbook_jobs SET status='cancelled',workflow_request=NULL
        WHERE id=$1 AND workflow_request='start'",
    )
    .bind(id)
    .execute(pool)
    .await?
    .rows_affected()
        == 1)
}

/// Commands and queries must target a live commission of this exact project.
pub(crate) async fn authorize(pool: &PgPool, user: Uuid, project: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "SELECT j.id FROM swartz.textbook_jobs j
        JOIN swartz.textbooks b ON b.id=j.book_id JOIN swartz.projects p ON p.id=b.project_id
        WHERE j.id=$1 AND j.run_id IS NULL AND j.status='writing'
          AND p.id=$2 AND p.owner_id=$3 AND p.deleted_at IS NULL",
    )
    .bind(id)
    .bind(project)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Data visible only inside an activity. The workflow never receives this row.
#[derive(sqlx::FromRow)]
pub(crate) struct Work {
    /// Durable operation and usage attribution key.
    pub id: Uuid,
    /// Identity for section images and publication.
    pub book: Uuid,
    /// Access boundary for credentials and research.
    pub user: Uuid,
    /// Owner's learning project.
    pub project: Uuid,
    /// Edition visible at admission, zero before publication.
    pub base_version: i64,
    /// Compare-and-set version of the working document.
    pub revision: i64,
    /// Review requirement fixed at the learner's choice.
    pub review: bool,
    /// Working document and assignments, never a public edition.
    pub draft: Json<Draft>,
    /// Approved goal, absent if the author must propose a first objective.
    pub goal: Option<String>,
    /// Approved instructional design for this version.
    pub plan: Json<Plan>,
    /// Project-specific learner background, without chat transcripts.
    pub audience: String,
    /// Maximum nesting depth from current project settings.
    pub depth: i32,
}

/// Resolve the owner and approved scope immediately before work. A deleted
/// project or changed edition cannot silently authorize a second writing scope.
pub(crate) async fn current(pool: &PgPool, id: Uuid) -> Result<Option<Work>> {
    Ok(sqlx::query_as("SELECT j.id,b.id AS book,p.owner_id AS \"user\",p.id AS project,
        j.base_version,j.draft_revision AS revision,j.review_required AS review,j.draft,
        g.markdown AS goal,l.plan,p.background AS audience,p.outline_depth AS depth
        FROM swartz.textbook_jobs j JOIN swartz.textbooks b ON j.book_id=b.id
        JOIN swartz.projects p ON p.id=b.project_id
        JOIN LATERAL (SELECT version,plan FROM swartz.plan_revisions WHERE project_id=p.id
            ORDER BY version DESC LIMIT 1) l ON true
        LEFT JOIN LATERAL (SELECT version,markdown FROM swartz.goal_revisions WHERE project_id=p.id
            ORDER BY version DESC LIMIT 1) g ON true
        WHERE j.id=$1 AND j.run_id IS NULL AND j.status='writing' AND p.deleted_at IS NULL
            AND l.version=(j.draft->>'planVersion')::bigint
            AND g.version IS NOT DISTINCT FROM (j.draft->>'goalVersion')::bigint
            AND j.base_version=coalesce((SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=b.id),0)")
        .bind(id).fetch_optional(pool).await?)
}

/// Save only the result of the expected writing step. A late activity cannot
/// overwrite a newer edit. Retain completed work even if the plan changed during
/// generation. The next admission check will stop before another paid call.
pub(crate) async fn save(pool: &PgPool, work: Work, originals: Vec<Original>) -> Result<()> {
    let images = images::prepare(pool, work.user, originals).await?;
    let mut tx = pool.begin().await?;
    let changed = sqlx::query(
        "UPDATE swartz.textbook_jobs SET draft=$2,draft_revision=draft_revision+1
        WHERE id=$1 AND status='writing' AND draft_revision=$3",
    )
    .bind(work.id)
    .bind(work.draft)
    .bind(work.revision)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if changed == 1 {
        images::save(&mut tx, work.book, images).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Cancel at a writing boundary. The next explicit commission may reuse the
/// manuscript. Finished or already reviewed editions are never affected.
pub(crate) async fn stop(pool: &PgPool, id: Uuid) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.textbook_jobs SET status='cancelled',workflow_request=NULL
        WHERE id=$1 AND run_id IS NULL AND status='writing'",
    )
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Recheck the locked head and scope. Replayed finalization after a committed
/// publication sees no active copy, so it cannot append another edition.
pub(crate) async fn finish(pool: &PgPool, work: Work) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, work.user, work.project).await?;
    let current: Option<i64> = sqlx::query_scalar(
        "SELECT draft_revision FROM swartz.textbook_jobs
        WHERE id=$1 AND status='writing' FOR UPDATE",
    )
    .bind(work.id)
    .fetch_optional(&mut *tx)
    .await?;
    if current != Some(work.revision) || work.draft.next(None) != Step::Publish {
        return Ok(());
    }
    let proposal = work.draft.0.proposal()?;
    if !jobs::base_is_current(
        &mut tx,
        work.project,
        work.book,
        work.base_version,
        &proposal,
    )
    .await?
    {
        return Err(Error::Conflict("book_changed"));
    }
    proposal
        .manuscript
        .validate(settings(&mut tx, work.project).await?.outline_depth)?;
    // A goal review may find no passages to change. The private guide alone
    // does not warrant an edition or a review decision.
    let unchanged = work.base_version != 0
        && revision(&mut tx, work.book, Some(work.base_version))
            .await?
            .is_some_and(|(_, book)| book.same_content(&proposal.manuscript));
    jobs::complete(
        &mut tx,
        work.id,
        work.project,
        work.book,
        (!unchanged).then_some(work.base_version),
        work.review,
        (!unchanged).then_some(proposal),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Reader projection for the current copy only. A previous edition never
/// changes while the author is working. Omit private planning notes and grants.
pub(super) async fn read(
    db: &mut PgConnection,
    book: Uuid,
    pictures: &mut std::collections::HashSet<String>,
) -> Result<Option<Value>> {
    let row: Option<(Uuid, String, i64, i64, Json<Saved>)> = sqlx::query_as(
        "SELECT id,status,base_version,draft_revision,draft FROM swartz.textbook_jobs
         WHERE book_id=$1 AND draft IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    )
    .bind(book)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(id, status, base, revision, saved)| {
        let mut view = json!({"id":id, "status":status, "revision":revision,"baseVersion":base,
            "pending":[]});
        let manuscript = match &saved.0 {
            Saved::Working(draft) => {
                view["planVersion"] = json!(draft.plan_version);
                view["goalVersion"] = json!(draft.goal_version);
                view["modelId"] = json!(draft.author.model_id);
                view["adapt"] = json!(draft.author.adapt);
                view["rewrite"] = json!(draft.author.rewrite);
                if status == "cancelled" {
                    view["remainingRequests"] = json!(draft.remaining_requests());
                }
                view["pending"] = json!(
                    draft
                        .book
                        .sections
                        .iter()
                        .filter(|s| draft.needs_text(s))
                        .map(|s| s.id)
                        .collect::<Vec<_>>()
                );
                &draft.book
            }
            Saved::Reviewed(p) => {
                view["planVersion"] = json!(p.plan_version);
                view["goalVersion"] = json!(p.goal_version);
                &p.manuscript
            }
        };
        pictures.extend(manuscript.image_urls());
        view["manuscript"] = manuscript.for_reader();
        view
    }))
}
