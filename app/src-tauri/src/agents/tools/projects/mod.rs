pub(crate) mod learning;

use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::ConversationPlacement, operations::WriteReceipt,
        projects::project::ProjectId,
    },
    services::{
        access::TutorContext,
        conversations::placement::{self, ChangeConversationProject},
        error::OperationError,
        projects::create::{self, CreateProject, CreatedProject, InitialConversation},
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateProjectArgs {
    pub name: String,
    /// Default empty, including inside an existing project. Linking is explicit.
    #[serde(default)]
    pub initial_conversation: CreationIntent,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum CreationIntent {
    #[default]
    Empty,
    AttachCurrent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ChangeCurrentConversationProjectArgs {
    pub project_id: Option<ProjectId>,
}

pub(crate) async fn create_project(
    store: &BusinessStore,
    context: &TutorContext,
    args: CreateProjectArgs,
) -> Result<WriteReceipt<CreatedProject>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    let initial_conversation = match args.initial_conversation {
        CreationIntent::Empty => InitialConversation::None {},
        CreationIntent::AttachCurrent => InitialConversation::Attach {
            conversation_id: context.conversation_id.clone(),
            expected_placement_revision: context.placement_revision.clone(),
        },
    };
    create::create_project(
        store,
        authority,
        CreateProject {
            operation_id: context.operation_id.clone(),
            name: args.name,
            initial_conversation,
        },
    )
    .await
}

pub(crate) async fn change_current_conversation_project(
    store: &BusinessStore,
    context: &TutorContext,
    args: ChangeCurrentConversationProjectArgs,
) -> Result<WriteReceipt<ConversationPlacement>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    placement::change_conversation_project(
        store,
        authority,
        ChangeConversationProject {
            operation_id: context.operation_id.clone(),
            conversation_id: context.conversation_id.clone(),
            project_id: args.project_id,
            expected_placement_revision: context.placement_revision.clone(),
        },
    )
    .await
}
