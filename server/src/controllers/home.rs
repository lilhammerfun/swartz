//! Project-specific study continuity for the authenticated workspace.
use crate::{AppState, middleware::User, models::Result, services::home};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post, put},
};
use uuid::Uuid;

/// Read persisted learning facts without starting a turn or recording a visit.
async fn resume(
    State(state): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<home::Resume>> {
    Ok(Json(home::resume(&state.pool, user, id).await?))
}

/// The browser supplies a placeholder in the learner's interface language.
#[derive(serde::Deserialize)]
struct DefaultProject {
    /// Editable until the learner chooses a name or asks the first question.
    title: String,
}

/// Resolve an empty project list without creating a conversation or calling a model.
async fn ensure_project(
    State(state): State<AppState>,
    User(user): User,
    Json(input): Json<DefaultProject>,
) -> Result<Json<serde_json::Value>> {
    let items = home::ensure_project(&state.pool, user, &input.title).await?;
    Ok(Json(serde_json::json!({"items":items})))
}

/// Name the automatically created project separately from the normal answer stream.
async fn name_project(
    State(state): State<AppState>,
    User(user): User,
    Path((project, run)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    home::name_project(&state, user, project, run).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Keep project reads behind the same authentication boundary as the chat.
pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/projects/{id}/resume", get(resume))
        .route("/projects/{id}/name-from/{run}", post(name_project))
        .route("/projects/default", put(ensure_project))
}
