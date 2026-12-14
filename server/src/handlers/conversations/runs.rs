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
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{convert::Infallible, time::Duration};
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// One question carries a stable admission key and an account-owned model selection.
pub(super) struct Send {
    /// Idempotency key that must remain stable when retransmitting the same request.
    pub(super) request_key: Uuid,
    /// Question body; whitespace-only input is rejected.
    pub(super) text: String,
    /// Current account's saved model connection; the request carries no API key.
    pub(super) connection_id: Uuid,
    /// Provider-native model ID used with the connection's provider to call Rig.
    pub(super) model_id: String,
    /// Requested overrides only. The server selects tools when the client sends no switches.
    #[serde(default)]
    pub(super) options: SendOptions,
    /// Small UTF-8 files are additional text parts in the user message.
    #[serde(default)]
    pub(super) attachments: Vec<Attachment>,
}

/// Only HTTP requests distinguish omitted tool switches from explicit opt-outs.
/// Persisted run snapshots always record the resolved capabilities, including on retries.
#[derive(Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct SendOptions {
    /// Request recent project context for an explicit Learning action.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) learning_request: Option<crate::models::learning::LearningRequest>,
    /// Override access to notes scoped to the current project.
    pub(super) notebook: Option<bool>,
    /// Override automatic web access through the owner's configured provider.
    pub(super) web: Option<bool>,
    /// An explicit provider reference must still match the account at admission.
    pub(super) web_connection: Option<crate::models::web::WebConnection>,
    /// Override delegation to a separate, tool-free model call.
    pub(super) subagent: Option<bool>,
    /// Override use of the server's configured sandbox.
    pub(super) terminal: Option<bool>,
    /// Omission keeps the model provider's default effort.
    pub(super) effort: Option<rig::completion::Effort>,
}

/// File contents are never written to the server's filesystem.
#[derive(Serialize, Deserialize)]
pub(super) struct Attachment {
    /// Original file name for display and identification by the model.
    pub(super) name: String,
    /// Decoded UTF-8 body provided as data to this conversation's model.
    pub(super) text: String,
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
    let run = super::admission::send(&s, u, id, i).await?;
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
/// Decide on a recorded draft. The client cannot change the author, body or destination.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct NoteDecision {
    /// Tool call belonging to the authorized, completed run.
    call_id: String,
    /// A positive decision creates the note in the same transaction as the recorded decision.
    approve: bool,
}

/// Return the authoritative run directly from storage even if final SSE publication is pending.
pub(super) async fn decide_note(
    State(s): State<AppState>,
    User(user): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
    Json(input): Json<NoteDecision>,
) -> Result<Json<Value>> {
    service::decide_note(&s, user, thread, id, &input.call_id, input.approve).await?;
    Ok(Json(store::run_view(&s.pool, thread, id).await?))
}
/// Deliver one answer to a live Rig call. Acceptance does not imply persistence of a draft.
pub(super) async fn answer(
    State(s): State<AppState>,
    User(user): User,
    Path((thread, id, question)): Path<(Uuid, Uuid, Uuid)>,
    Json(reply): Json<crate::models::learning::Reply>,
) -> Result<StatusCode> {
    let view = run_view(&s, user, thread, id).await?;
    let key = question.to_string();
    let preview = &view["questions"][&key];
    if view["status"] != "running" || preview.is_null() {
        return Err(Error::Conflict("question_closed"));
    }
    use crate::models::learning::Decision;
    if reply.decision == Decision::Approve && preview["draft"].is_null() {
        return Err(Error::Invalid("no_draft"));
    }
    if reply.decision == Decision::Answer {
        crate::models::nonempty(&reply.feedback)?;
    }
    let live = s
        .runs
        .get(id)
        .await
        .ok_or(Error::Conflict("question_closed"))?;
    live.questions
        .lock()
        .await
        .remove(&question)
        .ok_or(Error::Conflict("question_closed"))?
        .send(reply)
        .map_err(|_| Error::Conflict("question_closed"))?;
    Ok(StatusCode::NO_CONTENT)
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
