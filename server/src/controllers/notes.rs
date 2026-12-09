//! Folder and Markdown note API, preserving expected-version semantics at the HTTP boundary.
use super::auth::User;
use crate::{
    AppState,
    models::{Error, Result},
    services::notes,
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
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A full-document write uses an expected version for updates and no conversation reference.
pub struct NoteInput {
    /// Optional on creation; updates require the complete nonempty note title.
    pub title: Option<String>,
    #[serde(default)]
    /// Complete Markdown body saved as one document, not individual blocks.
    pub markdown: String,
    /// Destination folder owned by the same account; None places the note at the root.
    pub folder_id: Option<Uuid>,
    /// Version read by the editor; required for updates and ignored on creation.
    pub expected_version: Option<i64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// Folder naming and placement are saved atomically against the displayed version.
pub struct FolderInput {
    /// Nonempty folder name required for both creation and updates.
    pub title: String,
    /// Owned parent folder, or None for the root; cannot be this folder or its descendant.
    pub parent_id: Option<Uuid>,
    /// Version read by the editor; required for updates and ignored on creation.
    pub expected_version: Option<i64>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
/// Filter summaries without returning every document body.
pub struct Filter {
    /// Restrict results to this owned folder; None leaves folder filtering to `root`.
    pub folder_id: Option<Uuid>,
    #[serde(default)]
    /// Restrict results to the root when true; cannot be combined with folderId.
    pub root: bool,
    #[serde(default)]
    /// Literal substring search in titles and bodies; an empty string disables search.
    pub q: String,
}
/// List the account's live summaries with optional literal search.
pub async fn list(
    State(s): State<AppState>,
    User(u): User,
    Query(f): Query<Filter>,
) -> Result<Json<Value>> {
    if f.root && f.folder_id.is_some() {
        return Err(Error::Invalid("invalid_filter"));
    }
    Ok(Json(
        json!({"items":storage::notes::list(&s.pool,u,f.folder_id,f.root,&f.q).await?,"nextCursor":null}),
    ))
}
/// Load a live note's full Markdown for editing.
pub async fn get(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(
        storage::notes::note(&mut *s.pool.acquire().await?, u, id).await?,
    ))
}
/// Record an explicit opening without changing the document version or its content.
pub async fn open(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(storage::notes::open(&s.pool, u, id).await?))
}

/// Create an independent note without requiring a conversation or source reference.
pub async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<NoteInput>,
) -> Result<(StatusCode, Json<Value>)> {
    Ok((
        StatusCode::CREATED,
        Json(
            notes::save(
                &s,
                u,
                None,
                i.title.as_deref().unwrap_or("Untitled note"),
                &i.markdown,
                i.folder_id,
            )
            .await?,
        ),
    ))
}
/// Save a complete document only against the version shown to the editor.
pub async fn save(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<NoteInput>,
) -> Result<Json<Value>> {
    Ok(Json(
        notes::save(
            &s,
            u,
            Some((
                id,
                i.expected_version
                    .ok_or(Error::Invalid("version_required"))?,
            )),
            i.title.as_deref().ok_or(Error::Invalid("title_required"))?,
            &i.markdown,
            i.folder_id,
        )
        .await?,
    ))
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
pub async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<StatusCode> {
    notes::delete(&s, u, id, version(&h)?, false).await?;
    Ok(StatusCode::NO_CONTENT)
}
/// Read directory nodes without loading every note body.
pub async fn folders(State(s): State<AppState>, User(u): User) -> Result<Json<Value>> {
    Ok(Json(
        json!({"items":storage::notes::folders(&s.pool,u).await?}),
    ))
}
/// Create a folder under the virtual root or an existing live folder.
pub async fn create_folder(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<FolderInput>,
) -> Result<(StatusCode, Json<Value>)> {
    Ok((
        StatusCode::CREATED,
        Json(notes::folder(&s, u, None, &i.title, i.parent_id, None).await?),
    ))
}
/// Rename or move a folder, rejecting descendant destinations.
pub async fn save_folder(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<FolderInput>,
) -> Result<Json<Value>> {
    Ok(Json(
        notes::folder(
            &s,
            u,
            Some(id),
            &i.title,
            i.parent_id,
            Some(
                i.expected_version
                    .ok_or(Error::Invalid("version_required"))?,
            ),
        )
        .await?,
    ))
}
/// Soft-delete an empty folder; nonempty folders remain intact.
pub async fn delete_folder(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<StatusCode> {
    notes::delete(&s, u, id, version(&h)?, true).await?;
    Ok(StatusCode::NO_CONTENT)
}
