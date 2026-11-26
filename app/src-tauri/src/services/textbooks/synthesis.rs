use serde::{Deserialize, Serialize};

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::MessageSpan,
        operations::{OperationId, Revision, WriteReceipt},
        projects::project::ProjectId,
        textbooks::{
            TextbookBase, TextbookSnapshot,
            synthesis::{GeneratedSection, SynthesisDestination, SynthesisId, SynthesisSnapshot},
        },
    },
    services::{
        access::{LearnerAction, ReadAccess, SystemContext},
        error::OperationError,
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestTextbookSynthesis {
    pub operation_id: OperationId,
    /// Required even when source messages come from an unassigned conversation.
    pub project_id: ProjectId,
    pub base: TextbookBase,
    pub sources: Vec<MessageSpan>,
    pub instructions: String,
    pub destination: SynthesisDestination,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CancelTextbookSynthesis {
    pub operation_id: OperationId,
    pub synthesis_id: SynthesisId,
    pub expected_revision: Revision,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum CancelSynthesisResult {
    Cancelled,
    Requested,
    AlreadyCommitted { textbook: TextbookSnapshot },
}

pub(crate) struct PublishTextbookSynthesis {
    pub synthesis_id: SynthesisId,
    pub native_execution: String,
    pub expected_synthesis_revision: Revision,
    pub sections: Vec<GeneratedSection>,
}

/// Successful return means accepted, not that a textbook was already written.
pub(crate) async fn request_textbook_synthesis(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: RequestTextbookSynthesis,
) -> Result<WriteReceipt<SynthesisSnapshot>, OperationError> {
    todo!(
        "Persist fixed target/sources/base and queued synthesis; replay only returns the same synthesis, never restarts generation"
    )
}

pub(crate) async fn read_textbook_synthesis(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _synthesis_id: SynthesisId,
) -> Result<SynthesisSnapshot, OperationError> {
    todo!("Read accepted/running/committed/failed/cancelled separately from native stream delivery")
}

pub(crate) async fn cancel_textbook_synthesis(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _authority: &LearnerAction,
    _input: CancelTextbookSynthesis,
) -> Result<WriteReceipt<CancelSynthesisResult>, OperationError> {
    todo!(
        "Serialize cancellation with publication; committed publication wins explicitly and is not silently rolled back"
    )
}

pub(crate) async fn dispatch_textbook_synthesis(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _system: &SystemContext,
    _synthesis_id: SynthesisId,
) -> Result<SynthesisSnapshot, OperationError> {
    todo!(
        "Use Harness-owned Agent execution and recovery; REVIEW B: reconcile dispatch outcome before retry, keep background output out of the learner conversation"
    )
}

/// Commit textbook, citations, coverage, synthesis result and covered todos together.
pub(crate) async fn publish_textbook_synthesis(
    _store: &BusinessStore,
    _system: &SystemContext,
    _input: PublishTextbookSynthesis,
) -> Result<WriteReceipt<TextbookSnapshot>, OperationError> {
    todo!(
        "Check base revision and project activity; enforce one textbook per project and one publication per synthesis; do not move citations with conversations"
    )
}
