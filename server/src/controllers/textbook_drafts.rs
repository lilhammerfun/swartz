//! Explicit textbook commissioning and lifecycle controls, separate from
//! chat completion and the common approval endpoint.
use crate::{
    AppState,
    clients::temporal,
    middleware::User,
    models::{Error, Result, drafting::Author},
    services::drafting,
    storage::textbooks::drafts::{self, Scope},
    workers::drafts::Command,
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

/// Only version references and cost permissions come from the client.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Commission {
    /// Current published revision or zero before edition one.
    version: i64,
    /// Plan preview the learner agreed to fund.
    plan_version: i64,
    /// Absent for a plan written before a goal existed.
    goal_version: Option<i64>,
    /// Explicit model and research permissions.
    author: Author,
}

/// Return the durable job identity as soon as the writing intent commits.
async fn start(
    State(state): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(request): Json<Commission>,
) -> Result<(StatusCode, Json<Value>)> {
    let scope = Scope {
        version: Some(request.version),
        plan: request.plan_version,
        goal: request.goal_version,
    };
    let id = drafting::commission(&state, user, project, request.author, scope).await?;
    Ok((StatusCode::ACCEPTED, Json(json!({"id":id}))))
}

/// A signal records a request. The workflow applies it at the next safe boundary.
async fn control(
    State(state): State<AppState>,
    User(user): User,
    Path((project, id)): Path<(Uuid, Uuid)>,
    Json(command): Json<Command>,
) -> Result<StatusCode> {
    drafts::authorize(&state.pool, user, project, id).await?;
    if matches!(command, Command::Cancel) && drafts::withdraw(&state.pool, id).await? {
        state.editor.notify_one();
        return Ok(StatusCode::NO_CONTENT);
    }
    tokio::time::timeout(
        Duration::from_secs(5),
        temporal::signal(&state, id, command),
    )
    .await
    .map_err(|_| Error::Conflict("drafts_unavailable"))?
    .map_err(|_| Error::Conflict("drafts_unavailable"))?;
    Ok(StatusCode::NO_CONTENT)
}

/// Keep the existing textbook resource as the only browser entry point.
pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/projects/{id}/textbook/draft", post(start))
        .route("/projects/{id}/textbook/draft/{job}", post(control))
}
