//! One atomic operation for empty creation and creation with an existing conversation.

use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::{ConversationId, ConversationPlacement},
        operations::{OperationId, Revision, WriteReceipt},
        projects::project::ProjectSnapshot,
    },
    services::{access::LearnerAction, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateProject {
    pub operation_id: OperationId,
    pub name: String,
    /// Required at the Rust/IPC boundary; never inferred from the selected UI project.
    pub initial_conversation: InitialConversation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum InitialConversation {
    // An empty struct variant makes Serde reject extra fields for this intent too.
    None {},
    Attach {
        conversation_id: ConversationId,
        expected_placement_revision: Revision,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreatedProject {
    pub project: ProjectSnapshot,
    pub attached_conversation: Option<ConversationPlacement>,
}

/// Commit project + optional placement + successful receipt in ONE transaction.
///
/// Same ID/same payload replays the original receipt BEFORE checking current placement;
/// same ID/different payload fails. A conflict rolls back even the new project row.
/// Names are learner-chosen, nonblank, and need not be unique. No native session,
/// goal, plan, or textbook is implicitly created. IPC disconnect does not undo commit.
pub(crate) async fn create_project(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: CreateProject,
) -> Result<WriteReceipt<CreatedProject>, OperationError> {
    todo!(
        "Implement atomic project/placement/receipt commit; retries create exactly one project, and empty creation never moves the current conversation"
    )
}

#[cfg(test)]
mod tests;
