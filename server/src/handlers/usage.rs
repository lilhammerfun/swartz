//! Authenticated account settings and token reports. Clients supply local date boundaries in UTC.
use crate::{AppState, middleware::User, models::Result, storage::usage};
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, Utc};

/// Return the current limits for the settings form.
async fn limits(State(s): State<AppState>, User(user): User) -> Result<Json<usage::Limits>> {
    Ok(Json(
        usage::limits(&mut *s.pool.acquire().await?, user).await?,
    ))
}

/// Change future budgets for this account only.
async fn save(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<usage::Limits>,
) -> Result<StatusCode> {
    usage::save(&s.pool, user, input).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Absolute boundaries avoid assuming the server's local timezone.
#[derive(serde::Deserialize)]
struct Period {
    /// First instant included.
    start: DateTime<Utc>,
    /// First instant excluded.
    end: DateTime<Utc>,
}

/// Return task totals, never prompts, answers or provider secrets.
async fn report(
    State(s): State<AppState>,
    User(user): User,
    Query(period): Query<Period>,
) -> Result<Json<Vec<serde_json::Value>>> {
    Ok(Json(
        usage::report(&s.pool, user, period.start, period.end).await?,
    ))
}

/// Keep reads of the small settings independent of potentially large reports.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/model-limits", get(limits).put(save))
        .route("/token-usage", get(report))
}
