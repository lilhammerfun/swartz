//! IPC-only channels; business operations remain independent of Tauri.
#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use tauri::ipc::Channel;

use super::{access::learner_action, error::CommandError};
use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::{
            CancelTurnResult, ConversationId, ConversationPlacement, ConversationSnapshot,
            HistoryUpdate, TurnOutcome, TurnUpdate,
        },
        operations::{Page, WriteReceipt},
    },
    services::{
        access::ReadAccess,
        conversations::{
            native::{self, CancelConversationTurn, CreateConversation, StartConversationTurn},
            placement::{
                self, ArchiveConversation, ChangeConversationProject, RestoreConversation,
            },
            queries::{self, ListConversations},
        },
        error::OperationError,
    },
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn create_conversation(
    store: tauri::State<'_, BusinessStore>,
    harness: tauri::State<'_, HarnessService>,
    input: CreateConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    native::create_conversation(store.inner(), harness.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn list_conversations(
    store: tauri::State<'_, BusinessStore>,
    input: ListConversations,
) -> Result<Page<ConversationSnapshot>, CommandError> {
    queries::list_conversations(store.inner(), &ReadAccess::Learner, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn conversation_details(
    store: tauri::State<'_, BusinessStore>,
    conversation_id: ConversationId,
) -> Result<ConversationSnapshot, CommandError> {
    queries::conversation_details(store.inner(), &ReadAccess::Learner, conversation_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn open_conversation(
    store: tauri::State<'_, BusinessStore>,
    harness: tauri::State<'_, HarnessService>,
    conversation_id: ConversationId,
    updates: Channel<HistoryUpdate>,
) -> Result<ConversationSnapshot, CommandError> {
    native::open_conversation(
        store.inner(),
        harness.inner(),
        &ReadAccess::Learner,
        conversation_id,
        move |event| {
            updates
                .send(event)
                .map_err(|_| OperationError::StreamDisconnected)
        },
    )
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn start_conversation_turn(
    store: tauri::State<'_, BusinessStore>,
    harness: tauri::State<'_, HarnessService>,
    input: StartConversationTurn,
    updates: Channel<TurnUpdate>,
) -> Result<TurnOutcome, CommandError> {
    native::start_conversation_turn(store.inner(), harness.inner(), input, move |event| {
        updates
            .send(event)
            .map_err(|_| OperationError::StreamDisconnected)
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn cancel_conversation_turn(
    harness: tauri::State<'_, HarnessService>,
    input: CancelConversationTurn,
) -> Result<CancelTurnResult, CommandError> {
    native::cancel_conversation_turn(harness.inner(), input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn change_conversation_project(
    store: tauri::State<'_, BusinessStore>,
    input: ChangeConversationProject,
) -> Result<WriteReceipt<ConversationPlacement>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    placement::change_conversation_project(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn archive_conversation(
    store: tauri::State<'_, BusinessStore>,
    input: ArchiveConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    placement::archive_conversation(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn restore_conversation(
    store: tauri::State<'_, BusinessStore>,
    input: RestoreConversation,
) -> Result<WriteReceipt<ConversationSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    placement::restore_conversation(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
