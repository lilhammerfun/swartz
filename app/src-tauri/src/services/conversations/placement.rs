use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::{ConversationId, ConversationPlacement, ConversationSnapshot},
        operations::{OperationId, Revision, WriteReceipt},
        projects::project::ProjectId,
    },
    services::{access::LearnerAction, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ChangeConversationProject {
    pub operation_id: OperationId,
    pub conversation_id: ConversationId,
    pub project_id: Option<ProjectId>,
    pub expected_placement_revision: Revision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ArchiveConversation {
    pub operation_id: OperationId,
    pub conversation_id: ConversationId,
    pub expected_lifecycle_revision: Revision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RestoreConversation {
    pub operation_id: OperationId,
    pub conversation_id: ConversationId,
    pub expected_lifecycle_revision: Revision,
    pub destination_project_id: Option<ProjectId>,
}

pub(crate) async fn change_conversation_project(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: ChangeConversationProject,
) -> Result<WriteReceipt<ConversationPlacement>, OperationError> {
    todo!(
        "Conditionally update placement only; retain IDs/messages and all original project learning/textbook data; invalidate stale Tutor write context"
    )
}

pub(crate) async fn archive_conversation(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: ArchiveConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, OperationError> {
    todo!("REVIEW A: explicit learner archive; retain native history and decide active-turn guard")
}

pub(crate) async fn restore_conversation(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: RestoreConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, OperationError> {
    todo!(
        "REVIEW A: restore only to an explicit destination; never silently unassign conversations from deleted projects"
    )
}
