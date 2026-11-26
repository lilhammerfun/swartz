use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::MessageSpan,
        operations::WriteReceipt,
        projects::project::ProjectId,
        textbooks::{
            TextbookBase, TextbookSnapshot,
            synthesis::{SynthesisDestination, SynthesisSnapshot},
        },
    },
    services::{
        access::TutorContext,
        error::OperationError,
        textbooks::{
            queries::{self, ReadTextbook},
            synthesis::{self, RequestTextbookSynthesis},
        },
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestSynthesisArgs {
    /// Learner-selected target is required for an unassigned conversation.
    pub project_id: ProjectId,
    pub base: TextbookBase,
    pub sources: Vec<MessageSpan>,
    pub instructions: String,
    pub destination: SynthesisDestination,
}

pub(crate) async fn read_textbook(
    store: &BusinessStore,
    context: &TutorContext,
    args: ReadTextbook,
) -> Result<TextbookSnapshot, OperationError> {
    queries::read_textbook(store, &super::read_access(context), args).await
}

pub(crate) async fn request_textbook_synthesis(
    store: &BusinessStore,
    context: &TutorContext,
    args: RequestSynthesisArgs,
) -> Result<WriteReceipt<SynthesisSnapshot>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    synthesis::request_textbook_synthesis(
        store,
        authority,
        RequestTextbookSynthesis {
            operation_id: context.operation_id.clone(),
            project_id: args.project_id,
            base: args.base,
            sources: args.sources,
            instructions: args.instructions,
            destination: args.destination,
        },
    )
    .await
}
