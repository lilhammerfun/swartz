//! HTTP settings for personal projects; authentication supplies ownership, never the payload.
use crate::middleware::User;
use crate::{
    AppState,
    models::{Result, nonempty, project::Project},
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
struct Settings {
    /// Required project display name; whitespace-only values are rejected before persistence.
    pub title: String,
    /// Shared model instructions; omission means no additional instructions.
    #[serde(default)]
    pub background: String,
}

/// List projects available to the authenticated account.
async fn list(State(s): State<AppState>, User(u): User) -> Result<Json<Value>> {
    Ok(Json(json!({"items":store::list(&s.pool,u).await?})))
}

/// Create a project whose notes and chats share a single identity.
async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<Settings>,
) -> Result<(StatusCode, Json<Project>)> {
    nonempty(&i.title)?;
    Ok((
        StatusCode::CREATED,
        Json(store::create(&s.pool, u, i.title.trim(), &i.background).await?),
    ))
}

/// Replace the name and background used by subsequent requests in existing chats.
async fn update(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Settings>,
) -> Result<Json<Project>> {
    nonempty(&i.title)?;
    Ok(Json(
        store::update(&s.pool, u, id, i.title.trim(), &i.background).await?,
    ))
}

/// Delete the grouping and release both notes and chats in one transaction.
async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    let mut tx = s.pool.begin().await?;
    store::lock_for_delete(&mut tx, u, id).await?;
    store::detach_content(&mut tx, u, id).await?;
    store::soft_delete(&mut tx, u, id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Register the projects endpoints before the application adds shared API middleware.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects", axum::routing::get(list).post(create))
        .route(
            "/projects/{id}",
            axum::routing::patch(update).delete(delete),
        )
}
