//! Project-scoped Markdown note API, preserving expected-version semantics at the HTTP boundary.
use crate::middleware::User;
use crate::{
    AppState,
    models::{Error, Result, nonempty},
    storage,
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
mod placement;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A full-document write uses an expected version for updates and no conversation reference.
struct NoteInput {
    /// Optional on creation; updates require the complete nonempty note title.
    pub title: Option<String>,
    #[serde(default)]
    /// Complete Markdown body saved as one document, not individual blocks.
    pub markdown: String,
    /// Optional project belonging to this account. None leaves the note ungrouped.
    pub project_id: Option<Uuid>,
    /// Version read by the editor; required for updates and ignored on creation.
    pub expected_version: Option<i64>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
/// Filter summaries without returning every document body.
struct Filter {
    /// Restrict results to this owned project. None leaves project filtering to `root`.
    pub project_id: Option<Uuid>,
    #[serde(default)]
    /// Select notes without a project when true; cannot be combined with projectId.
    pub root: bool,
    #[serde(default)]
    /// Literal substring search in titles and bodies; an empty string disables search.
    pub q: String,
}
/// Unfiltered summaries populate workspace navigation. A search without an
/// explicit project always belongs to Default, including non-UI callers.
async fn list(
    State(s): State<AppState>,
    User(u): User,
    Query(f): Query<Filter>,
) -> Result<Json<Value>> {
    if f.root && f.project_id.is_some() {
        return Err(Error::Invalid("invalid_filter"));
    }
    let ungrouped = f.root || (f.project_id.is_none() && !f.q.is_empty());
    let items = storage::notes::list(&s.pool, u, f.project_id, ungrouped, &f.q).await?;
    Ok(Json(json!({"items":items,"nextCursor":null})))
}
/// Load a live note's full Markdown for editing.
async fn get(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(
        storage::notes::note(&mut *s.pool.acquire().await?, u, id).await?,
    ))
}
/// Record an explicit opening without changing the document version or its content.
async fn open(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(storage::notes::open(&s.pool, u, id).await?))
}

/// Create an independent note without requiring a conversation or source reference.
async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<NoteInput>,
) -> Result<(StatusCode, Json<Value>)> {
    Ok((
        StatusCode::CREATED,
        Json(
            write_note(
                &s.pool,
                u,
                None,
                i.title.as_deref().unwrap_or("Untitled note"),
                &i.markdown,
                i.project_id,
            )
            .await?,
        ),
    ))
}
/// Save a complete document only against the version shown to the editor.
async fn save(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<NoteInput>,
) -> Result<Json<Value>> {
    Ok(Json(
        write_note(
            &s.pool,
            u,
            Some((
                id,
                i.expected_version
                    .ok_or(Error::Invalid("version_required"))?,
            )),
            i.title.as_deref().ok_or(Error::Invalid("title_required"))?,
            &i.markdown,
            i.project_id,
        )
        .await?,
    ))
}
/// Lock the destination before writing so project deletion cannot strand a note.
async fn write_note(
    pool: &sqlx::PgPool,
    user: Uuid,
    target: Option<(Uuid, i64)>,
    title: &str,
    markdown: &str,
    project: Option<Uuid>,
) -> Result<Value> {
    nonempty(title)?;
    let mut tx = pool.begin().await?;
    if let Some(project) = project {
        storage::projects::destination(&mut tx, user, project).await?;
    }
    let value = if let Some((id, version)) = target {
        storage::notes::save_note(&mut tx, user, id, title, markdown, project, version).await?
    } else {
        storage::notes::create_note(&mut tx, user, title, markdown, project).await?
    };
    tx.commit().await?;
    Ok(value)
}

/// Read a quoted ETag-style expected version for deletion.
fn version(headers: &HeaderMap) -> Result<i64> {
    headers
        .get("if-match")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim_matches('"').parse().ok())
        .ok_or(Error::Invalid("version_required"))
}
/// Soft-delete one note; stale editor writes subsequently fail.
async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<StatusCode> {
    storage::notes::delete_note(&mut *s.pool.acquire().await?, u, id, version(&h)?).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Register the notes endpoints before the application adds shared API middleware.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/notes", axum::routing::get(list).post(create))
        .route("/notes/suggest", axum::routing::post(placement::suggest))
        .route(
            "/notes/{id}",
            axum::routing::get(get).put(save).delete(delete),
        )
        .route("/notes/{id}/open", axum::routing::post(open))
}
