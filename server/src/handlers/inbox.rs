//! Signed-in inbox navigation and read receipts. Decisions remain with the
//! community and textbook endpoints that own their permissions and transitions.
use crate::{AppState, middleware::User, models::Result, storage::inbox};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Pending work remains actionable even when it has already been read.
#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum Filter {
    #[default]
    All,
    Unread,
    Pending,
}

/// Browsing never takes an account ID from the client.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Browse {
    /// Subset of the account's visible items, defaulting to all.
    filter: Filter,
    /// Zero-based position in the selected subset.
    offset: u32,
}

/// Return a continuation only if another matching message exists.
async fn list(
    State(s): State<AppState>,
    User(user): User,
    Query(b): Query<Browse>,
) -> Result<Json<Value>> {
    const PAGE: u32 = 20;
    let mut items = inbox::list(
        &s.pool,
        user,
        matches!(b.filter, Filter::Unread),
        matches!(b.filter, Filter::Pending),
        b.offset,
        i64::from(PAGE) + 1,
    )
    .await?;
    let more = items.len() > PAGE as usize;
    items.truncate(PAGE as usize);
    Ok(Json(
        json!({"items":items,"nextOffset":if more { b.offset.checked_add(PAGE) } else { None }}),
    ))
}

/// Acknowledge the selected message without disclosing another reader's inbox.
async fn read(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    inbox::mark_read(&s.pool, user, Some(id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Acknowledge the entire current inbox, including further pages.
async fn read_all(State(s): State<AppState>, User(user): User) -> Result<StatusCode> {
    inbox::mark_read(&s.pool, user, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Use the account namespace and the application's existing origin checks.
pub(super) fn router() -> Router<AppState> {
    Router::new()
        .route("/inbox", get(list))
        .route("/inbox/{id}/read", put(read))
        .route("/inbox/read", put(read_all))
}
