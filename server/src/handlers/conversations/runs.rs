//! Admit run requests and project live snapshots to the thread owner over HTTP and SSE.
use crate::{
    AppState,
    middleware::User,
    models::{Error, Result, conversation::RunKey},
    services::conversations as service,
    storage::conversations as store,
    workers::conversations::Action,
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
    /// The current primary view, supplied only by a support composer.
    pub(super) primary: Option<crate::models::conversation::Primary>,
    /// Idempotency key that must remain stable when retransmitting the same request.
    pub(super) request_key: Uuid,
    /// Replace this visible question and regenerate from the preceding context.
    pub(super) edit_message_id: Option<Uuid>,
    /// Question body. A new turn may consist solely of uploaded files.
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
    /// Uploaded file identifiers in display order. Names and MIME types come from storage.
    #[serde(default)]
    pub(super) file_ids: Vec<Uuid>,
    /// Explicit mentions in selection order. The server supplies all titles and bodies.
    #[serde(default)]
    pub(super) mentions: Vec<crate::models::conversation::Mention>,
    /// A reference from the adjacent reader, scoped to this question only.
    #[serde(default)]
    pub(super) textbook: Option<crate::models::textbook::Selection>,
}

/// Only HTTP requests distinguish omitted tool switches from explicit opt-outs.
/// Persisted run snapshots always record the resolved capabilities, including on retries.
#[derive(Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct SendOptions {
    /// Request recent project context for an explicit Learning action.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) learning_request: Option<crate::models::learning::LearningRequest>,
    /// Exact goal or plan selected in history. A selection only requests a review.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) restore_version: Option<i64>,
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
    // A committed decision or terminal result wins over an older process
    // snapshot, including the gap between the HTTP commit and worker wakeup.
    if matches!(view["status"].as_str(), Some("running" | "cancelling"))
        && let Some(live) = s.runs.get(id).await
    {
        let snapshot = live.updates.borrow().clone();
        if (snapshot["status"] == "saving"
            || (view["status"] == "running"
                && snapshot["revision"].as_i64() > view["revision"].as_i64()))
            && let (Some(target), Some(source)) = (view.as_object_mut(), snapshot.as_object())
        {
            target.extend(source.clone());
        }
    }
    Ok(view)
}
/// Acknowledge only after the reply, business effects and continuation commit together.
pub(super) async fn answer(
    State(s): State<AppState>,
    User(user): User,
    Path((thread, id, question)): Path<(Uuid, Uuid, Uuid)>,
    Json(reply): Json<crate::models::learning::Reply>,
) -> Result<StatusCode> {
    service::answer(&s, RunKey { user, thread, id }, question, reply).await?;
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
/// Only the owner of this exact active attempt can control it. Ask User replies
/// use the question endpoint so plain text cannot bypass the decision protocol.
pub(super) async fn control(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
    Json(action): Json<Action>,
) -> Result<Json<Value>> {
    let view = run_view(&s, u, thread, id).await?;
    let paused = view["paused"] == true;
    if view["status"] != "running"
        || view["questions"].as_object().is_some_and(|q| !q.is_empty())
        || matches!(action, Action::Resume) && !paused
        || matches!(action, Action::Pause) && paused
    {
        return Err(Error::Conflict("run_control_unavailable"));
    }
    if let Action::Steer { text } = &action {
        crate::models::nonempty(text)?;
    }
    s.runs
        .get(id)
        .await
        .ok_or(Error::Conflict("run_control_unavailable"))?
        .control(action)
        .await?;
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
/// Signal only the existing driver for this authorized run to retry its database operation.
pub(super) async fn save(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    if run_view(&s, u, thread, id).await?["saveFailed"] != true {
        return Err(Error::Conflict("result_unavailable"));
    }
    s.runs
        .get(id)
        .await
        .ok_or(Error::Conflict("result_unavailable"))?
        .retry_save()
        .await?;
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
