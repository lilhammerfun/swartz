//! Immutable project learning goals and the metadata used to browse their history.
use chrono::{DateTime, Utc};
use serde::Serialize;

/// A complete snapshot, including the current goal when selected by highest version.
#[derive(Clone, Serialize, serde::Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct GoalRevision {
    /// Project-local sequence number starting at one.
    pub version: i64,
    /// Free-form Markdown preserved exactly as approved.
    pub markdown: String,
    /// Database time of insertion, including when restoring an older snapshot.
    pub created_at: DateTime<Utc>,
}

/// History entries omit the body until the owner opens a specific version.
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct GoalSummary {
    /// Version to request within the selected project.
    pub version: i64,
    /// UTC insertion time for display, independent of version ordering.
    pub created_at: DateTime<Utc>,
}
