//! Typed application entry points around native capabilities; no second conversation runtime.

use serde::{Deserialize, Serialize};

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::{
            CancelTurnResult, ConversationId, ConversationSnapshot, HistoryUpdate, TurnId,
            TurnOutcome, TurnUpdate,
        },
        operations::{OperationId, WriteReceipt},
        projects::project::ProjectId,
    },
    services::{
        access::{LearnerAction, ReadAccess},
        error::OperationError,
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateConversation {
    pub operation_id: OperationId,
    pub project_id: Option<ProjectId>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartConversationTurn {
    pub conversation_id: ConversationId,
    /// Correlates transport attempts; it does NOT claim native prompt deduplication.
    pub invocation_id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CancelConversationTurn {
    pub conversation_id: ConversationId,
    pub turn_id: TurnId,
}

pub(crate) async fn create_conversation(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _authority: &LearnerAction,
    _input: CreateConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, OperationError> {
    todo!(
        "REVIEW B: native create + local registration recovery; never claim a cross-store transaction or blindly recreate after an unknown native result"
    )
}

/// Replays durable history without resetting expiry or appending replay as new messages.
pub(crate) async fn open_conversation(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _access: &ReadAccess,
    _conversation_id: ConversationId,
    _updates: impl FnMut(HistoryUpdate) -> Result<(), OperationError> + Send,
) -> Result<ConversationSnapshot, OperationError> {
    todo!(
        "Adapt native load/recovery with stable message IDs and original timestamps; stream failure is not history deletion"
    )
}

/// Channel callbacks are transport-neutral; only commands/ owns Tauri Channel.
pub(crate) async fn start_conversation_turn(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _input: StartConversationTurn,
    _updates: impl FnMut(TurnUpdate) -> Result<(), OperationError> + Send,
) -> Result<TurnOutcome, OperationError> {
    todo!(
        "Delegate persistence/execution to Harness; report accepted vs terminal separately; no automatic prompt resend after timeout/disconnect"
    )
}

pub(crate) async fn cancel_conversation_turn(
    _harness: &HarnessService,
    _input: CancelConversationTurn,
) -> Result<CancelTurnResult, OperationError> {
    todo!(
        "Request native cancellation; already committed tools and durable partial messages remain; Requested is not the final Cancelled outcome"
    )
}
