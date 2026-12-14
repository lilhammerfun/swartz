//! Report process liveness independently of PostgreSQL readiness.
use crate::{AppState, storage};
use axum::{Json, extract::State, http::StatusCode};
use serde_json::{Value, json};

/// Identify the running build without contacting external services.
async fn live() -> Json<Value> {
    Json(json!({"status": "ok","revision":option_env!("SWARTZ_REVISION").unwrap_or("development")}))
}

/// Check the database without making a model request.
async fn ready(State(s): State<AppState>) -> StatusCode {
    if storage::ready(&s.pool).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

/// Expose probes under the same version prefix as other API operations.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/health/live", axum::routing::get(live))
        .route("/health/ready", axum::routing::get(ready))
}
