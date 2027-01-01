//! Shared business errors and execution input; HTTP and SQL representations belong to their boundaries.
pub mod activity;
pub(crate) mod approval;
pub(crate) mod community;
pub mod conversation;
pub mod drafting;
pub mod goals;
pub mod identity;
pub(crate) mod learning;
pub mod project;
pub(crate) mod textbook;
pub mod web;
use serde_json::Value;

/// Business failures retain safe public codes; infrastructure sources stay on the server.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(&'static str),
    #[error("{0}")]
    Conflict(&'static str),
    #[error("too_many_codes")]
    TooManyCodes,
    #[error("not_found")]
    NotFound,
    #[error("unauthenticated")]
    Unauthorized,
    #[error("version_conflict")]
    VersionConflict(Value),
    #[error("storage_unavailable")]
    Storage(#[from] sqlx::Error),
    #[error("service_unavailable")]
    Internal(#[from] anyhow::Error),
}
pub type Result<T> = std::result::Result<T, Error>;

/// Reject empty user-visible names at the operation that owns the input.
pub fn nonempty(text: &str) -> Result<()> {
    if text.trim().is_empty() {
        Err(Error::Invalid("empty_text"))
    } else {
        Ok(())
    }
}

pub mod files;
