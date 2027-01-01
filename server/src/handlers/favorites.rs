//! Account library shortcuts. Clients supply resource identities, never titles or URLs.
use crate::{AppState, middleware::User, models::Result, storage::favorites};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// A public bookmark needs only a share ID. A private book may specify a section.
#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase", deny_unknown_fields)]
enum Target {
    Share {
        share_id: Uuid,
    },
    Note {
        note_id: Uuid,
    },
    Textbook {
        project_id: Uuid,
        section_id: Option<Uuid>,
    },
}

/// Share one ordered collection between the sidebar and the full page.
async fn list(State(s): State<AppState>, User(user): User) -> Result<Json<Value>> {
    Ok(Json(json!({"items":favorites::list(&s.pool,user).await?})))
}

/// Repeated saves preserve the original order.
async fn save(
    State(s): State<AppState>,
    User(user): User,
    Json(target): Json<Target>,
) -> Result<StatusCode> {
    match target {
        Target::Share { share_id } => favorites::share(&s.pool, user, share_id).await?,
        Target::Note { note_id } => favorites::note(&s.pool, user, note_id).await?,
        Target::Textbook {
            project_id,
            section_id,
        } => favorites::textbook(&s.pool, user, project_id, section_id).await?,
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Remove a shortcut without writing to the referenced resource.
async fn remove(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    favorites::remove(&s.pool, user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Mount under the authenticated workspace API.
pub(super) fn router() -> Router<AppState> {
    Router::new()
        .route("/favorites", get(list).put(save))
        .route("/favorites/{id}", delete(remove))
}
