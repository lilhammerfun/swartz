//! Project identity and lifecycle for the new business operations.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; legacy reader DTOs remain in the parent module"
)]

use serde::{Deserialize, Serialize};

use crate::models::operations::{Revision, Timestamp};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct ProjectId(pub String);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectSnapshot {
    pub id: ProjectId,
    pub name: String,
    pub revision: Revision,
    pub lifecycle: ProjectLifecycle,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ProjectLifecycle {
    Active,
    // REVIEW: retain goal/plan/textbook read-only after deletion; no hard purge contract yet.
    Deleted { at: Timestamp },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectSummary {
    pub project: ProjectSnapshot,
    pub conversation_count: u64,
    pub has_goal: bool,
    pub has_plan: bool,
    pub has_textbook: bool,
}
