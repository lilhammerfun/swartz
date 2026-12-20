//! Search the signed-in reader's current project without changing its open resources.
use crate::{AppState, middleware::User, models::Result, storage::search};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use serde::Deserialize;
use uuid::Uuid;

/// A blank query requests explicit visits. Offsets count only visible results.
#[derive(Deserialize, Default)]
struct Search {
    /// Literal phrase, independent of the selected category.
    #[serde(default)]
    q: String,
    /// Omit to search all four resource types.
    kind: Option<search::Kind>,
    /// Number of results already displayed for this query.
    #[serde(default)]
    offset: usize,
}

/// Authenticate and scope both recent visits and keyword hits to the requested project.
async fn find(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Query(query): Query<Search>,
) -> Result<Json<search::Page>> {
    Ok(Json(
        search::find(
            &s.pool,
            user,
            project,
            query.q.trim(),
            query.kind,
            query.offset,
        )
        .await?,
    ))
}

/// Mount the project search beside the other authenticated project resources.
pub(crate) fn router() -> Router<AppState> {
    Router::new().route("/projects/{id}/search", get(find))
}
