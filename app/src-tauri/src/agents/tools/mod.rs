//! Tools expose only the capability needed in the current learner conversation.

pub(crate) mod projects;
pub(crate) mod textbooks;

use crate::{
    models::conversations::sessions::ConversationSnapshot,
    services::{
        access::{ReadAccess, TutorContext},
        conversations::queries::conversation_details,
        error::OperationError,
        projects::queries::{ProjectDetails, project_details},
    },
    storage::business::BusinessStore,
};

pub(crate) const TOOL_NAMES: &[&str] = &[
    "read_learning_context",
    "create_project",
    "change_current_conversation_project",
    "revise_learning",
    "select_plan_item",
    "skip_plan_item",
    "include_plan_item",
    "record_mastery_assessment",
    "read_textbook",
    "request_textbook_synthesis",
];

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LearningContext {
    pub conversation: ConversationSnapshot,
    pub project: Option<ProjectDetails>,
}

pub(super) fn read_access(context: &TutorContext) -> ReadAccess {
    ReadAccess::Tutor {
        conversation_id: context.conversation_id.clone(),
        project_id: context.project_id.clone(),
        placement_revision: context.placement_revision.clone(),
    }
}

pub(crate) async fn read_learning_context(
    store: &BusinessStore,
    context: &TutorContext,
) -> Result<LearningContext, OperationError> {
    let access = read_access(context);
    let conversation =
        conversation_details(store, &access, context.conversation_id.clone()).await?;
    let project = match &context.project_id {
        Some(id) => Some(project_details(store, &access, id.clone()).await?),
        None => None,
    };
    Ok(LearningContext {
        conversation,
        project,
    })
}

#[cfg(test)]
mod tests;
