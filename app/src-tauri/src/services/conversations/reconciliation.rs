//! Internal projections from native facts. User history remains in Harness.

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::{
            ConversationId, ConversationSnapshot, MessageRef, NativeSessionId,
        },
        operations::{Revision, Timestamp, WriteReceipt},
        projects::project::ProjectId,
    },
    services::{access::SystemContext, error::OperationError},
    storage::business::BusinessStore,
};

pub(crate) struct RegisterNativeConversation {
    pub native_session_id: NativeSessionId,
    pub initial_project_id: Option<ProjectId>,
}

pub(crate) struct DurableExchange {
    pub message: MessageRef,
    pub occurred_at: Timestamp,
    pub native_checkpoint: String,
    pub expected_exchange_revision: Revision,
}

pub(crate) async fn register_native_conversation(
    _store: &BusinessStore,
    _system: &SystemContext,
    _input: RegisterNativeConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, OperationError> {
    todo!(
        "Enforce one-to-one native identity; registration retry must not reset existing placement or lifecycle"
    )
}

pub(crate) async fn reconcile_native_conversations(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _system: &SystemContext,
) -> Result<Vec<ConversationId>, OperationError> {
    todo!(
        "REVIEW B: identify Swartz learner sessions separately from background synthesis sessions; preserve archived/deleted placement"
    )
}

pub(crate) async fn observe_conversation_exchange(
    _store: &BusinessStore,
    _system: &SystemContext,
    _input: DurableExchange,
) -> Result<(), OperationError> {
    todo!(
        "Advance exchange projection from original durable native facts; viewing/replay/tool progress never counts as a new exchange"
    )
}
