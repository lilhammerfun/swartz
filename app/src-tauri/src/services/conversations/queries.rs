use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::{ConversationId, ConversationSnapshot},
        operations::{Page, PageRequest},
        projects::project::ProjectId,
    },
    services::{access::ReadAccess, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum ConversationScope {
    Unassigned {},
    Project { project_id: ProjectId },
    Archived {},
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ListConversations {
    pub scope: ConversationScope,
    pub page: PageRequest,
}

pub(crate) async fn list_conversations(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _input: ListConversations,
) -> Result<Page<ConversationSnapshot>, OperationError> {
    todo!(
        "Filter by Swartz placement/lifecycle; archived project conversations must never reappear as unassigned"
    )
}

pub(crate) async fn conversation_details(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _conversation_id: ConversationId,
) -> Result<ConversationSnapshot, OperationError> {
    todo!("Read business metadata and native availability, without copying message history")
}
