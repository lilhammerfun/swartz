//! HTTP routes, request extraction, response projection and safe error mapping.
pub mod auth;
pub mod connections;
pub mod conversations;
pub mod notes;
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

pub mod projects;
