//! Project study-time preferences and estimates.
use crate::{AppState, middleware::User, models::Result, storage::study};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use uuid::Uuid;

/// Browsing never starts a study interval.
async fn estimate(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<study::Estimate>> {
    Ok(Json(study::read(&s.pool, user, id).await?))
}

/// Apply new effort and idle preferences going forward.
async fn settings(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    Json(settings): Json<study::Settings>,
) -> Result<StatusCode> {
    study::change(&s.pool, user, id, Some(settings)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Freeze the estimate until a new user message.
async fn pause(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    study::change(&s.pool, user, id, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Register time controls independently from textbook and conversation routes.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects/{id}/study", get(estimate).put(settings))
        .route("/projects/{id}/study/pause", axum::routing::post(pause))
}
