//! Admit run requests and project live snapshots to the thread owner over HTTP and SSE.
use crate::{
    AppState,
    middleware::User,
    models::{Error, Result},
    services::conversations as service,
    storage::conversations as store,
    workers,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::sse::{Event, KeepAlive, Sse},
};
use serde::Deserialize;
use serde_json::Value;
use std::{convert::Infallible, time::Duration};
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// One question carries a stable admission key and an account-owned model selection.
pub(super) struct Send {
    /// Idempotency key that must remain stable when retransmitting the same request.
    request_key: Uuid,
    /// Question body; whitespace-only input is rejected.
    text: String,
    /// Current account's saved model connection; the request carries no API key.
    connection_id: Uuid,
    /// Provider-native model ID used with the connection's provider to call Rig.
    model_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A retry gets its own admission key while reusing the original persisted model input.
pub(super) struct Retry {
    /// Idempotency key that must remain stable when retransmitting the same request.
    request_key: Uuid,
}
/// Accept a question once and return its asynchronous run identity.
pub(super) async fn send(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Send>,
) -> Result<(StatusCode, Json<Value>)> {
    let run = super::admission::send(
        &s,
        u,
        id,
        i.request_key,
        &i.text,
        i.connection_id,
        &i.model_id,
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(run_view(&s, u, id, run).await?)))
}
/// Read the latest persisted or process-live run snapshot after authorizing its thread.
async fn run_view(s: &AppState, u: Uuid, thread: Uuid, id: Uuid) -> Result<Value> {
    store::view(&s.pool, u, thread).await?;
    let mut view = store::run_view(&s.pool, thread, id).await?;
    let persisted_status = view["status"].clone();
    if let Some(live) = s.runs.get(id).await {
        let snapshot = live.updates.borrow().clone();
        if let (Some(target), Some(source)) = (view.as_object_mut(), snapshot.as_object()) {
            target.extend(source.clone());
        }
    }
    if persisted_status == "cancelling" {
        view["status"] = persisted_status;
    }
    Ok(view)
}
/// Query a run without causing model execution.
pub(super) async fn get_run(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Request cancellation and return the current state.
pub(super) async fn stop(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    service::stop(&s, u, thread, id).await?;
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Retry an eligible failed question without inserting another user message.
pub(super) async fn retry(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
    Json(i): Json<Retry>,
) -> Result<(StatusCode, Json<Value>)> {
    let new = super::admission::retry(&s, u, thread, id, i.request_key).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(run_view(&s, u, thread, new).await?),
    ))
}
/// Save an existing in-memory result again, without accepting client-authored model output.
pub(super) async fn save(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    store::view(&s.pool, u, thread).await?;
    workers::conversations::save(&s, u, thread, id).await?;
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Subscribe to coalesced snapshots; reconnecting always sends the latest complete display snapshot.
pub(super) async fn events(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Sse<impl futures::Stream<Item = std::result::Result<Event, Infallible>>>> {
    let mut receiver = s.runs.get(id).await.map(|live| live.updates.subscribe());
    let initial = run_view(&s, u, thread, id).await?;
    let stream = async_stream::stream! {
        yield Ok(Event::default().event("run.snapshot").data(initial.to_string()));
        if let Some(ref mut receiver) = receiver {
            while receiver.changed().await.is_ok() {
                // A transient read failure should reconnect, not remove a thread from the UI.
                match store::view(&s.pool, u, thread).await {
                    Ok(_) => {}
                    Err(Error::NotFound) => {
                        yield Ok(Event::default().event("thread.deleted").data("{}"));
                        break;
                    }
                    Err(_) => break,
                }
                let value = receiver.borrow_and_update().clone();
                let terminal = matches!(value["status"].as_str(), Some("succeeded" | "failed" | "cancelled" | "interrupted"));
                yield Ok(Event::default().event("run.snapshot").data(value.to_string()));
                if terminal {
                    break;
                }
            }
        }
    };
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}
