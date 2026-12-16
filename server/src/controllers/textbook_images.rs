//! Serve the exact private original. The route never accepts an arbitrary remote URL.
use crate::{AppState, middleware::User, models::Result, storage::textbooks::images};
use axum::{
    Router,
    extract::{Path, State},
    http::header,
    response::IntoResponse,
    routing::get,
};
use uuid::Uuid;

/// The global private response layer also sets no-store and no-referrer.
async fn image(
    State(state): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse> {
    let (mime, data) = images::read(&state.pool, user, id).await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        data,
    ))
}

/// Isolate authenticated binary responses from the JSON reader projection.
pub(crate) fn router() -> Router<AppState> {
    Router::new().route("/textbook/images/{id}", get(image))
}
