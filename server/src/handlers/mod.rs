//! HTTP routes, request extraction, response projection and safe error mapping.
mod connections;
mod conversations;
mod favorites;
mod goals;
mod health;
mod notes;
mod projects;
mod study;
mod textbooks;
mod usage;
use crate::models::Error;
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
impl IntoResponse for Error {
    /// Map business failures without returning SQL, upstream bodies, or credentials.
    fn into_response(self) -> Response {
        let (status, code, details) = match self {
            Self::Invalid(code) => (StatusCode::UNPROCESSABLE_ENTITY, code, None),
            Self::Conflict(code) => (StatusCode::CONFLICT, code, None),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found", None),
            Self::TooManyCodes => (StatusCode::TOO_MANY_REQUESTS, "too_many_codes", None),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthenticated", None),
            Self::VersionConflict(value) => (StatusCode::CONFLICT, "version_conflict", Some(value)),
            Self::Storage(error) => {
                tracing::error!(error = %error, "Storage operation failed");
                (StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable", None)
            }
            Self::Internal(_) => {
                tracing::error!("Service operation failed");
                (StatusCode::SERVICE_UNAVAILABLE, "service_unavailable", None)
            }
        };
        (
            status,
            Json(json!({"error":{"code":code,"message":code,"details":details}})),
        )
            .into_response()
    }
}

/// Combine business routes without resolving process state or changing their URLs.
pub(crate) fn router() -> axum::Router<crate::AppState> {
    axum::Router::new()
        .merge(health::router())
        .merge(connections::router())
        .merge(projects::router())
        .merge(goals::router())
        .merge(study::router())
        .merge(usage::router())
        .merge(textbooks::router())
        .merge(conversations::router())
        .merge(notes::router())
        .merge(favorites::router())
}
