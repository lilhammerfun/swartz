//! Tauri transport for the restricted ACP operations used by Swartz.
use crate::agents::HarnessService;
use serde_json::Value;
use tauri::ipc::Channel;

#[tauri::command]
pub(crate) async fn harness_request(
    service: tauri::State<'_, HarnessService>,
    method: String,
    params: Value,
    events: Channel<Value>,
) -> Result<Value, String> {
    service
        .request(method, params, move |update| {
            let _ = events.send(update);
        })
        .await
}

#[tauri::command]
pub(crate) fn cancel_harness(
    service: tauri::State<'_, HarnessService>,
    session_id: String,
) -> Result<(), String> {
    service.cancel(session_id)
}
