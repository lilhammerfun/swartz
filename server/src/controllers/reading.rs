//! Account reading preferences shared by chat, textbooks and notes.
use crate::{AppState, middleware::User, models::Result, storage};
use axum::{Json, Router, extract::State, http::StatusCode, routing::put};
use serde::Deserialize;

/// Browser-independent rendering choices for the authenticated reader.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadingSettings {
    /// Use the workspace accent for diagram nodes instead of neutral gray.
    themed_diagrams: bool,
}

/// Change only the signed-in account. The session projection supplies subsequent reads.
async fn save(
    State(state): State<AppState>,
    User(reader): User,
    Json(settings): Json<ReadingSettings>,
) -> Result<StatusCode> {
    storage::reading::set_themed_diagrams(&state.pool, reader, settings.themed_diagrams).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Keep personal preferences independent of project and textbook settings.
pub(crate) fn router() -> Router<AppState> {
    Router::new().route("/reading-settings", put(save))
}
