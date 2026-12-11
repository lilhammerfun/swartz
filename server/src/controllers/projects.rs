//! HTTP settings for personal projects; authentication supplies ownership, never the payload.
use super::auth::User;
use crate::{
    AppState,
    models::{Result, project::Project},
    services::projects as service,
    storage::projects as store,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Explicitly saved settings; an omitted background clears it on replacement.
#[derive(Deserialize)]
pub struct Settings {
    /// Required project display name; whitespace-only values are rejected by the service.
    pub title: String,
    /// Shared model instructions; omission means no additional instructions.
    #[serde(default)]
    pub background: String,
}

/// List projects available to the authenticated account.
pub async fn list(State(s): State<AppState>, User(u): User) -> Result<Json<Value>> {
    Ok(Json(json!({"items":store::list(&s.pool,u).await?})))
}

/// Create a project without implicitly creating a chat or a notebook.
pub async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<Settings>,
) -> Result<(StatusCode, Json<Project>)> {
    Ok((
        StatusCode::CREATED,
        Json(service::save(&s, u, None, &i.title, &i.background).await?),
    ))
}

/// Replace the name and background used by subsequent requests in existing chats.
pub async fn update(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Settings>,
) -> Result<Json<Project>> {
    Ok(Json(
        service::save(&s, u, Some(id), &i.title, &i.background).await?,
    ))
}

/// Delete only the grouping; all chats become ungrouped in the same transaction.
pub async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    service::delete(&s, u, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
