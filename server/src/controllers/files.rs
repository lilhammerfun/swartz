//! Authenticated, same-origin uploads and downloads. Never accept a client-supplied object path.
use crate::{
    AppState,
    middleware::User,
    models::{Result, files::File},
    services::files,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::header,
    response::IntoResponse,
    routing::{get, post},
};
use uuid::Uuid;

#[derive(serde::Deserialize)]
/// The original filename is display metadata only.
struct Upload {
    /// Caller-supplied display label, never part of the storage key.
    name: String,
}

/// Classify the body on the server instead of trusting a browser MIME header.
async fn upload(
    State(state): State<AppState>,
    User(user): User,
    Query(input): Query<Upload>,
    data: Bytes,
) -> Result<Json<File>> {
    Ok(Json(
        files::upload(&state.pool, user, input.name, data.to_vec()).await?,
    ))
}
/// Serve only the authenticated owner's file. Text is never interpreted as HTML.
async fn read(
    State(state): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse> {
    let f = crate::storage::files::owned(&mut *state.pool.acquire().await?, user, &[id])
        .await?
        .remove(0);
    let data = crate::clients::files::read(id).await?;
    Ok((
        [
            (header::CONTENT_TYPE, f.mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; sandbox".into(),
            ),
        ],
        data,
    ))
}
/// Apply the binary limit only to this endpoint; ordinary JSON requests keep their own limit.
pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/files",
            post(upload).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route("/files/{id}", get(read))
}
