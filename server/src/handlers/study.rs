//! Account learning preferences, project activity and study-time estimates.
use crate::{
    AppState,
    middleware::User,
    models::Result,
    storage::{learning, study},
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use uuid::Uuid;

/// Personal learning context is editable independently of any project's settings.
#[derive(serde::Serialize, serde::Deserialize)]
struct Profile {
    /// General experience and preferences for future turns. Empty clears the account profile.
    profile: String,
}

/// Only the authenticated account may read its personal learning context.
async fn profile(State(s): State<AppState>, User(user): User) -> Result<Json<Profile>> {
    Ok(Json(Profile {
        profile: learning::personal_profile(&s.pool, user).await?,
    }))
}

/// Replace the account default without revising any ongoing book or project.
async fn save_profile(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<Profile>,
) -> Result<StatusCode> {
    learning::save_profile(&s.pool, user, &input.profile).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Return the project's daily counts without starting a study interval.
/// The calendar may lag writes by the cache's short lifetime.
async fn activity(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<study::Activity>> {
    Ok(Json(
        study::activity(&s.pool, s.cache.as_ref(), user, id).await?,
    ))
}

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

/// Register activity and time controls independently from textbook and conversation routes.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/learner-profile", get(profile).put(save_profile))
        .route("/projects/{id}/study", get(estimate).put(settings))
        .route("/projects/{id}/study/activity", get(activity))
        .route("/projects/{id}/study/pause", axum::routing::post(pause))
}
