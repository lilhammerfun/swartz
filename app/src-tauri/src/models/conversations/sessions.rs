//! Swartz placement metadata and references into Harness-owned durable history.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

use serde::{Deserialize, Serialize};

use crate::models::{
    operations::{Revision, Timestamp},
    projects::project::ProjectId,
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct ConversationId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct NativeSessionId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct MessageId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct TurnId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MessageRef {
    pub conversation_id: ConversationId,
    /// Must survive native replay and restart; a random UI ID is not valid here.
    pub message_id: MessageId,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MessageSpan {
    pub message: MessageRef,
    pub part_id: String,
    /// Half-open UTF-8 byte range in the original text part, at character boundaries.
    pub start_byte: u64,
    pub end_byte: u64,
    pub content_digest: String,
    /// Citation excerpt, not a second copy of the conversation history.
    pub quote: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConversationPlacement {
    pub conversation_id: ConversationId,
    pub project_id: Option<ProjectId>,
    pub revision: Revision,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ConversationLifecycle {
    Active,
    Archived {
        at: Timestamp,
        reason: ArchiveReason,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ArchiveReason {
    LearnerRequested,
    ProjectDeleted { project_id: ProjectId },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum NativeAvailability {
    Available,
    Unavailable,
    NotYetVerified,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConversationSnapshot {
    pub id: ConversationId,
    pub native_session_id: NativeSessionId,
    pub title: String,
    pub placement: ConversationPlacement,
    pub lifecycle: ConversationLifecycle,
    pub lifecycle_revision: Revision,
    pub native_availability: NativeAvailability,
    /// Derived from durable exchanges; viewing/replaying a session never updates it.
    pub last_exchange_at: Option<Timestamp>,
    pub exchange_checkpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HistoryMessage {
    pub reference: MessageRef,
    pub role: HistoryRole,
    pub parts: Vec<TextPart>,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum HistoryRole {
    Learner,
    Tutor,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TextPart {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum HistoryUpdate {
    Message { message: HistoryMessage },
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum TurnUpdate {
    Accepted {
        turn_id: TurnId,
    },
    TextDelta {
        message_id: Option<MessageId>,
        text: String,
    },
    BusinessWriteCommitted {
        operation_id: crate::models::operations::OperationId,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum TurnOutcome {
    Completed { turn_id: TurnId },
    Cancelled { turn_id: TurnId },
    Failed { turn_id: TurnId, code: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum CancelTurnResult {
    Requested,
    AlreadyFinished,
}
