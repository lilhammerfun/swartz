//! Common decisions for a specific, previously issued review. Ordinary replies
//! and operational commands such as retry are not approval decisions.
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Only Approve permits the operation described by the frozen preview.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub(crate) enum Decision {
    Approve,
    Decline,
    Defer,
}

/// The owner of the pending content determines how deferral affects its lifetime.
#[derive(Clone, Copy, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub(crate) enum Subject {
    Learning,
    Textbook,
}

/// Identities from a locked pending request. The caller never supplies draft content.
pub(crate) struct Review {
    /// Server-issued question or editorial job ID, distinct from a provider call ID.
    pub id: Uuid,
    /// Originating exchange, absent only for a textbook commissioned directly from a plan.
    pub run: Option<Uuid>,
    /// The authenticated owner of the preview.
    pub user: Uuid,
    /// Business operation that prepared the preview.
    pub subject: Subject,
}
