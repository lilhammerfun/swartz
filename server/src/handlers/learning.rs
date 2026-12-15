//! Project learning reads and explicit user choices. No request can supply replacement content.
use crate::storage::study;
use crate::{
    AppState,
    middleware::User,
    models::{
        Result,
        learning::{Learning, Plan},
    },
    storage::learning,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use serde_json::{Value, json};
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

/// Fetch both optional documents and the current node facts together.
async fn current(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Learning>> {
    Ok(Json(learning::current(&s.pool, user, id).await?))
}

/// Browse plan versions in descending order.
async fn history(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(
        json!({"items":learning::history(&s.pool,user,id).await?}),
    ))
}

/// Inspect an immutable plan without selecting it.
async fn revision(
    State(s): State<AppState>,
    User(user): User,
    Path((id, version)): Path<(Uuid, i64)>,
) -> Result<Json<Plan>> {
    Ok(Json(learning::revision(&s.pool, user, id, version).await?))
}

/// Select the current learning item or explicitly deselect it with JSON null.
async fn focus(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    Json(node): Json<Option<Uuid>>,
) -> Result<StatusCode> {
    learning::select(&s.pool, user, id, node, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Exclude or re-include one item without overwriting explanation progress.
async fn skip(
    State(s): State<AppState>,
    User(user): User,
    Path((id, node)): Path<(Uuid, Uuid)>,
    Json(skip): Json<bool>,
) -> Result<StatusCode> {
    learning::select(&s.pool, user, id, Some(node), Some(skip)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Find original explanations and follow-up discussions in this project.
async fn links(
    State(s): State<AppState>,
    User(user): User,
    Path((id, node)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<Value>>> {
    Ok(Json(learning::links(&s.pool, user, id, node).await?))
}

/// Keep immutable documents separate from user-controlled process facts.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects/{id}/learning", get(current))
        .route("/projects/{id}/study", get(estimate).put(settings))
        .route("/projects/{id}/study/pause", axum::routing::post(pause))
        .route("/projects/{id}/plan/revisions", get(history))
        .route("/projects/{id}/plan/revisions/{version}", get(revision))
        .route("/projects/{id}/focus", put(focus))
        .route("/projects/{id}/nodes/{node}/skipped", put(skip))
        .route("/projects/{id}/nodes/{node}/links", get(links))
}
