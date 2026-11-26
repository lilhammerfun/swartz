use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::ConversationId,
        operations::{OperationId, Revision, WriteReceipt},
        projects::project::{ProjectId, ProjectSnapshot},
    },
    services::{access::LearnerAction, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RenameProject {
    pub operation_id: OperationId,
    pub project_id: ProjectId,
    pub expected_revision: Revision,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteProject {
    pub operation_id: OperationId,
    pub project_id: ProjectId,
    pub expected_revision: Revision,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeletedProject {
    pub project: ProjectSnapshot,
    pub archived_conversations: Vec<ConversationId>,
}

pub(crate) async fn rename_project(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: RenameProject,
) -> Result<WriteReceipt<ProjectSnapshot>, OperationError> {
    todo!("Rename only, preserving project identity and all associated learning data")
}

/// Membership and deletion serialize: archive only conversations still owned at commit.
pub(crate) async fn delete_project(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: DeleteProject,
) -> Result<WriteReceipt<DeletedProject>, OperationError> {
    todo!(
        "REVIEW A: atomic project tombstone + conversation archive + todo closure; retain history, never move conversations to unassigned; decide active-run guard and retained material policy"
    )
}
