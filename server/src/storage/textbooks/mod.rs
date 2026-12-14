//! Owner-scoped book reading, preferences, version switches and anchored discussions.
//! A project lock serializes writes. No model call holds a transaction open.
pub(crate) mod jobs;
use super::{connections, conversations, learning, projects};
use crate::models::{
    Error, Result,
    conversation::visible_markdown,
    nonempty,
    textbook::{Manuscript, Proposal, Settings},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// Project-level preferences apply before the first draft and to future edits.
async fn settings(db: &mut PgConnection, project: Uuid) -> Result<Settings> {
    Ok(sqlx::query_as(
        "SELECT outline_depth,author_connection,author_model FROM swartz.projects WHERE id=$1",
    )
    .bind(project)
    .fetch_one(db)
    .await?)
}

/// Retrieve the book started by the first plan. This does not impose a project-wide
/// uniqueness rule on future books or volumes.
async fn first(db: &mut PgConnection, project: Uuid) -> Result<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM swartz.textbooks WHERE project_id=$1 AND origin_plan=1")
            .bind(project)
            .fetch_optional(db)
            .await?,
    )
}

/// Fetch a specific revision or the current head without copying older manuscripts.
async fn revision(
    db: &mut PgConnection,
    book: Uuid,
    version: Option<i64>,
) -> Result<Option<(i64, Manuscript)>> {
    let row: Option<(i64, Json<Manuscript>)> = sqlx::query_as(
        "SELECT version,manuscript FROM swartz.textbook_revisions
         WHERE book_id=$1 AND ($2::bigint IS NULL OR version=$2) ORDER BY version DESC LIMIT 1",
    )
    .bind(book)
    .bind(version)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(v, m)| (v, m.0)))
}

/// Only a caller holding the project lock may advance the visible revision.
async fn append(
    db: &mut PgConnection,
    book: Uuid,
    version: i64,
    manuscript: &Manuscript,
    reason: &str,
    undo: Option<i64>,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,undo_of)
        VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(book)
    .bind(version)
    .bind(Json(manuscript))
    .bind(reason)
    .bind(undo)
    .execute(db)
    .await?;
    Ok(())
}

/// Keep the project sidebar current without sending an entire manuscript or a
/// review copy on every poll. Include the job ID so two proposals for the same
/// edition cannot be mistaken for one another.
pub(crate) async fn status(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object(
           'version',(SELECT max(version) FROM swartz.textbook_revisions WHERE book_id=b.id),
           'jobs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'status',status) ORDER BY created_at,id)
              FROM swartz.textbook_jobs WHERE book_id=b.id AND status NOT IN ('done','declined')), '[]'))
         FROM swartz.projects p LEFT JOIN swartz.textbooks b ON b.project_id=p.id AND b.origin_plan=1
         WHERE p.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL",
    )
    .bind(project)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}

/// Read one complete edition, its live links and any outstanding request for consent.
/// Removed chats never supply titles, messages or navigation destinations.
pub(crate) async fn read(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    version: Option<i64>,
) -> Result<Value> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let book = first(&mut tx, project).await?;
    let has_plan: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM swartz.plan_revisions WHERE project_id=$1)",
    )
    .bind(project)
    .fetch_one(&mut *tx)
    .await?;
    let mut view = json!({"id":book,"settings":settings(&mut tx,project).await?,"hasPlan":has_plan,
        "history":[],"sources":{},"discussions":[],"jobs":[]});
    let Some(book) = book else {
        if version.is_some() {
            return Err(Error::NotFound);
        }
        tx.commit().await?;
        return Ok(view);
    };
    let history:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('version',version,'createdAt',created_at,
        'reason',reason,'undoOf',undo_of) FROM swartz.textbook_revisions WHERE book_id=$1 ORDER BY version DESC")
        .bind(book).fetch_all(&mut *tx).await?;
    view["history"] = json!(history);
    let mut runs = Vec::new();
    if let Some((v, content)) = revision(&mut tx, book, version).await? {
        view["version"] = json!(v);
        runs.extend(
            content
                .sections
                .iter()
                .flat_map(|s| s.sources.iter().copied()),
        );
        view["manuscript"] = content.for_reader();
    } else if version.is_some() {
        return Err(Error::NotFound);
    }
    let jobs:Vec<(Value,Option<Json<Proposal>>)>=sqlx::query_as(
        "SELECT jsonb_build_object('id',id,'status',status,'error',error,'baseVersion',base_version),proposal
         FROM swartz.textbook_jobs WHERE book_id=$1 AND status IN ('writing','queued','failed','proposed','deferred')
         ORDER BY created_at,id")
        .bind(book).fetch_all(&mut *tx).await?;
    view["jobs"]=Value::Array(jobs.into_iter().map(|(mut job,proposal)|{
        if let Some(Json(p))=proposal{
            runs.extend(p.manuscript.sections.iter().flat_map(|s|s.sources.iter().copied()));
            job["proposal"]=json!({"manuscript":p.manuscript.for_reader(),"reason":p.reason,"impact":p.impact});
        }
        job
    }).collect());
    view["sources"] = sqlx::query_scalar(
        "SELECT coalesce(jsonb_object_agg(r.id,
        jsonb_build_object('threadId',t.id,'messageId',r.result_message_id,'title',t.title)),'{}')
        FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE r.id=ANY($1) AND t.owner_id=$2 AND root.project_id=$3 AND r.status='succeeded'
        AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(runs)
    .bind(user)
    .bind(project)
    .fetch_one(&mut *tx)
    .await?;
    let discussions:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('threadId',t.id,'title',t.title,
        'version',q.version,'sectionId',q.section_id,'quote',q.quote,'occurrence',q.occurrence,'heading',q.heading)
        FROM swartz.textbook_quotes q JOIN swartz.threads t ON t.id=q.thread_id
        WHERE q.book_id=$1 AND t.owner_id=$2 AND t.project_id=$3 AND t.deleted_at IS NULL ORDER BY t.updated_at DESC")
        .bind(book).bind(user).bind(project).fetch_all(&mut *tx).await?;
    view["discussions"] = json!(discussions);
    tx.commit().await?;
    Ok(view)
}

/// Do not silently prune an existing book to satisfy a smaller depth setting.
pub(crate) async fn configure(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    prefs: Settings,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    if prefs.outline_depth < 1 {
        return Err(Error::Invalid("invalid_outline_depth"));
    }
    match (prefs.author_connection, &prefs.author_model) {
        (Some(id), Some(model)) => {
            nonempty(model)?;
            connections::credential(&mut *tx, user, id).await?;
        }
        (None, None) => {}
        _ => return Err(Error::Invalid("incomplete_author_model")),
    }
    if let Some(id) = first(&mut tx, project).await?
        && let Some((_, m)) = revision(&mut tx, id, None).await?
        && m.sections.iter().any(|s| s.level > prefs.outline_depth)
    {
        return Err(Error::Conflict("outline_would_be_truncated"));
    }
    sqlx::query("UPDATE swartz.projects SET outline_depth=$2,author_connection=$3,author_model=$4 WHERE id=$1")
        .bind(project).bind(prefs.outline_depth).bind(prefs.author_connection).bind(prefs.author_model)
        .execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Undo a selected change against the version the reader saw. An outstanding
/// reorganization must be decided first so an approval cannot overwrite an undo.
pub(crate) async fn undo(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    version: i64,
    head: i64,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    let book = first(&mut tx, project).await?.ok_or(Error::NotFound)?;
    if version <= 1 {
        return Err(Error::Invalid("no_earlier_revision"));
    }
    if sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM swartz.textbook_jobs WHERE book_id=$1 AND status IN ('proposed','deferred'))",
    )
    .bind(book)
    .fetch_one(&mut *tx)
    .await?
    {
        return Err(Error::Conflict("review_pending"));
    }
    let (latest, current) = revision(&mut tx, book, None)
        .await?
        .ok_or(Error::NotFound)?;
    if latest != head {
        return Err(Error::VersionConflict(json!({"version":latest})));
    }
    let (_, before) = revision(&mut tx, book, Some(version - 1))
        .await?
        .ok_or(Error::NotFound)?;
    let (_, after) = revision(&mut tx, book, Some(version))
        .await?
        .ok_or(Error::NotFound)?;
    let restored = Manuscript::undo(
        &before,
        &after,
        &current,
        settings(&mut tx, project).await?.outline_depth,
    )?;
    append(
        &mut tx,
        book,
        latest + 1,
        &restored,
        &format!("Undo v{version}"),
        Some(version),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// A quote selects a specific occurrence in rendered text, never a similar
/// passage from another version. The entire section is a valid selection.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Selection {
    /// Edition the learner was actually reading.
    version: i64,
    /// Stable section within that edition.
    section_id: Uuid,
    /// Selected visible text, retained with the discussion.
    quote: String,
    /// Zero-based occurrence among identical passages in this section.
    occurrence: i32,
    /// Anchor a whole-section question to its real heading, including planned sections.
    #[serde(default)]
    heading: bool,
}

/// Open a real conversation anchored in the immutable edition. Its first user
/// message uses the same quote prefix as an answer branch, without inventing an answer.
pub(crate) async fn discuss(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    input: Selection,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let book = first(&mut tx, project).await?.ok_or(Error::NotFound)?;
    let (_, m) = revision(&mut tx, book, Some(input.version))
        .await?
        .ok_or(Error::NotFound)?;
    let section = m
        .sections
        .iter()
        .find(|s| s.id == input.section_id)
        .ok_or(Error::NotFound)?;
    let normalize = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let quote = normalize(&input.quote);
    if input.heading {
        if input.quote != section.title || input.occurrence != 0 {
            return Err(Error::Invalid("invalid_passage"));
        }
    } else if quote.is_empty()
        || input.occurrence < 0
        || normalize(&visible_markdown(&section.markdown))
            .match_indices(&quote)
            .nth(input.occurrence as usize)
            .is_none()
    {
        return Err(Error::Invalid("invalid_passage"));
    }
    let thread = Uuid::new_v4();
    conversations::insert(&mut tx, user, thread, &section.title, None, json!([])).await?;
    conversations::set_project(&mut tx, user, thread, Some(project)).await?;
    sqlx::query(
        "INSERT INTO swartz.textbook_quotes(thread_id,book_id,version,section_id,quote,occurrence,heading)
        VALUES ($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(thread)
    .bind(book)
    .bind(input.version)
    .bind(section.id)
    .bind(input.quote)
    .bind(input.occurrence)
    .bind(input.heading)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(thread)
}

/// Give teaching the original passage and the current explanation under the
/// same identity, if still present. Never match a different section by title.
pub(crate) async fn reading_context(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    thread: Uuid,
) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('quotedVersion',q.version,'quote',q.quote,'heading',q.heading,
            'originalTitle',original->>'title','originalText',original->>'markdown',
            'currentVersion',r.version,'currentText',s->>'markdown','currentTitle',s->>'title')
        FROM swartz.threads t JOIN swartz.textbook_quotes q ON q.thread_id=t.root_thread_id
        JOIN swartz.textbooks b ON b.id=q.book_id AND b.project_id=$1
        JOIN swartz.textbook_revisions prior ON prior.book_id=q.book_id AND prior.version=q.version
        JOIN LATERAL jsonb_array_elements(prior.manuscript->'sections') original ON (original->>'id')::uuid=q.section_id
        JOIN LATERAL (SELECT version,manuscript FROM swartz.textbook_revisions WHERE book_id=b.id
                      ORDER BY version DESC LIMIT 1) r ON true
        LEFT JOIN LATERAL jsonb_array_elements(r.manuscript->'sections') s ON (s->>'id')::uuid=q.section_id
        WHERE t.id=$2 AND t.owner_id=$3 AND t.deleted_at IS NULL")
        .bind(project).bind(thread).bind(user).fetch_optional(pool).await?)
}
