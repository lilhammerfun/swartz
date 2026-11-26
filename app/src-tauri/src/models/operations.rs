//! Metadata for committed business operations, not Harness execution history.
//!
//! Short writes commit state and receipt atomically. Same ID/same normalized input
//! returns the original result without another change; different input is rejected.
//! A dropped IPC receiver does not cancel or undo a commit. Revision conflicts require
//! a fresh read and a new user operation, not blind replay with a modified payload.
//! Native creation/prompt deduplication is a separate Harness capability, not a promise
//! made by these receipts. Accepted synthesis records are not published textbooks.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct OperationId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct Revision(pub String);

/// RFC 3339 UTC. Loading a record must preserve its original timestamp.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct Timestamp(pub String);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PageRequest {
    pub cursor: Option<String>,
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<String>,
}

/// State changes and this receipt commit together. Replay never reapplies the change.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WriteReceipt<T> {
    pub operation_id: OperationId,
    pub committed_at: Timestamp,
    pub replayed: bool,
    pub result: T,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ReceiptLookup {
    Committed {
        operation_id: OperationId,
        operation: String,
        committed_at: Timestamp,
        result: serde_json::Value,
    },
    /// The first invocation may still be running. Retry the SAME ID and payload.
    NoCommittedReceipt,
}
