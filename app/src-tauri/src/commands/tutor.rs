//! Adapt window identity, IPC payloads and event channels; model execution belongs to Rig.

use crate::{
    models::conversations::{ChatSession, ChatSnapshot, CreateChat},
    services::tutor::{TutorEvent, TutorRequest, TutorResult, TutorService},
};
use std::sync::Arc;
use tauri::ipc::Channel;

/// Read authoritative native chats and optionally import the previous browser snapshot.
#[tauri::command]
pub(crate) async fn load_conversations(
    service: tauri::State<'_, TutorService>,
    legacy: Option<ChatSnapshot>,
) -> Result<Vec<ChatSession>, String> {
    service.conversations(legacy).await
}

/// Create and return a persisted empty project chat.
#[tauri::command]
pub(crate) async fn create_tutor_conversation(
    service: tauri::State<'_, TutorService>,
    input: CreateChat,
) -> Result<ChatSession, String> {
    service.create(input).await
}

/// Submit this input and send persisted Started and subsequent streaming views through Channel.
#[tauri::command]
pub(crate) async fn run_tutor(
    service: tauri::State<'_, TutorService>,
    window: tauri::WebviewWindow,
    request: TutorRequest,
    events: Channel<TutorEvent>,
) -> Result<TutorResult, String> {
    service
        .run(
            window.label(),
            request,
            Arc::new(move |event| {
                events
                    .send(event)
                    .map_err(|_| "The conversation window is no longer available.".to_owned())
            }),
        )
        .await
}

/// Cancel an attempt owned by this window; ECS records its stop and partial output.
#[tauri::command]
pub(crate) async fn cancel_tutor(
    service: tauri::State<'_, TutorService>,
    window: tauri::WebviewWindow,
    request_id: String,
) -> Result<bool, String> {
    service.cancel(window.label(), &request_id).await
}
