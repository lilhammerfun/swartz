//! HTTP settings for personal projects; authentication supplies ownership, never the payload.
use crate::middleware::User;
use crate::{
    AppState,
    models::{Error, Result, nonempty, project::Project},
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
    /// New projects review the cumulative draft unless the creator selects direct publication.
    #[serde(rename = "reviewTextbook")]
    review_textbook: Option<bool>,
    /// Required project display name; whitespace-only values are rejected before persistence.
    pub title: String,
    /// Shared model instructions; omission means no additional instructions.
    #[serde(default)]
    pub background: String,
}

/// Changes to the project form preserve omitted display preferences.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateSettings {
    /// The same name and context fields used when creating a project.
    #[serde(flatten)]
    settings: Settings,
    /// Hide replies without affecting the questions or their full conversations.
    show_answer_preview: Option<bool>,
    /// A positive number of visual lines, independent of character count.
    answer_preview_lines: Option<i32>,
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
        Json(
            store::insert(
                &s.pool,
                u,
                i.title.trim(),
                &i.background,
                false,
                i.review_textbook.unwrap_or(true),
            )
            .await?,
        ),
    ))
}

/// Save project context and display preferences together.
async fn update(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<UpdateSettings>,
) -> Result<Json<Project>> {
    nonempty(&i.settings.title)?;
    if i.answer_preview_lines.is_some_and(|lines| lines <= 0) {
        return Err(Error::Invalid("invalid_preview_lines"));
    }
    Ok(Json(
        store::update(
            &s.pool,
            u,
            id,
            i.settings.title.trim(),
            &i.settings.background,
            i.show_answer_preview,
            i.answer_preview_lines,
        )
        .await?,
    ))
}

/// Soft-delete the project along with its notes, chats, subthreads and active runs.
async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    crate::services::projects::delete(&s, u, id).await?;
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
