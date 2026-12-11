//! Conversation HTTP operations and resumable snapshot subscriptions with owner checks.
use super::auth::User;
use crate::{
    AppState,
    models::{Error, Result, nonempty},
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
use serde_json::{Value, json};
use std::{convert::Infallible, time::Duration};
use uuid::Uuid;
#[derive(Deserialize)]
/// Renaming requires an explicit nonempty display name.
pub struct Title {
    /// Required by the rename operation; omission returns title_required.
    pub title: Option<String>,
}
/// New chats may start in a personal project; subthreads derive membership from their root.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Create {
    /// Omission uses the default title until the first question.
    pub title: Option<String>,
    /// Owned live project or None for an ungrouped chat.
    pub project_id: Option<Uuid>,
}

/// Reassign a root chat without changing any message or subthread identity.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Membership {
    /// Destination project; explicit null moves the chat to Ungrouped.
    pub project_id: Option<Uuid>,
}

/// Move a root chat; subthreads immediately follow because membership is stored only on the root.
pub async fn move_project(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Membership>,
) -> Result<Json<Value>> {
    service::move_project(&s, u, id, i.project_id).await?;
    Ok(Json(store::view(&s.pool, u, id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A fork references one completed answer in the path-selected source thread.
pub struct Branch {
    /// Final answer from a successfully completed run in the source thread.
    pub source_message_id: Uuid,
    /// Nonempty selected text quoted in the new thread's first question.
    pub selected_text: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// One question carries a stable admission key and an account-owned model selection.
pub struct Send {
    /// Idempotency key that must remain stable when retransmitting the same request.
    pub request_key: Uuid,
    /// Question body; whitespace-only input is rejected.
    pub text: String,
    /// Current account's saved model connection; the request carries no API key.
    pub connection_id: Uuid,
    /// Provider-native model ID used with the connection's provider to call Rig.
    pub model_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A retry gets its own admission key while reusing the original persisted model input.
pub struct Retry {
    /// Idempotency key that must remain stable when retransmitting the same request.
    pub request_key: Uuid,
}
/// List root conversations for the current account.
pub async fn list(State(s): State<AppState>, User(u): User) -> Result<Json<Value>> {
    Ok(Json(
        json!({"items":store::list(&s.pool,u,None).await?,"nextCursor":null}),
    ))
}
/// Create a thread without executing an empty prompt.
pub async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    let id = service::create(&s, u, i.title.as_deref(), i.project_id).await?;
    Ok((
        StatusCode::CREATED,
        Json(store::view(&s.pool, u, id).await?),
    ))
}
/// Read a live thread's public identity.
pub async fn get(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(store::view(&s.pool, u, id).await?))
}
/// Change only the display name of a thread.
pub async fn rename(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Title>,
) -> Result<Json<Value>> {
    let title = i.title.ok_or(Error::Invalid("title_required"))?;
    nonempty(&title)?;
    store::rename(&s.pool, u, id, &title).await?;
    Ok(Json(store::view(&s.pool, u, id).await?))
}
/// Soft-delete a provenance subtree; no notebook operation is performed.
pub async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    service::delete(&s, u, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
/// Read only this thread's own timeline, not its inherited model context.
pub async fn messages(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    let thread = store::view(&s.pool, u, id).await?;
    let root = Uuid::parse_str(thread["rootThreadId"].as_str().ok_or(Error::NotFound)?)
        .map_err(anyhow::Error::from)?;
    let branches: Vec<Value> = store::list(&s.pool, u, Some(root))
        .await?
        .into_iter()
        .filter(|b| b["sourceThreadId"] == id.to_string())
        .collect();
    Ok(Json(
        json!({"items":store::messages(&s.pool,u,id).await?,"runs":store::run_views(&s.pool,id).await?,"branches":branches,"nextBeforeSeq":null}),
    ))
}
/// Fork from a final answer using the actual source thread's full protocol prefix.
pub async fn branch(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Branch>,
) -> Result<(StatusCode, Json<Value>)> {
    let child = service::branch(&s, u, id, i.source_message_id, &i.selected_text).await?;
    Ok((
        StatusCode::CREATED,
        Json(store::view(&s.pool, u, child).await?),
    ))
}
/// List all subthreads flat, regardless of their provenance depth.
pub async fn related(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    let root = store::view(&s.pool, u, id).await?;
    if root["rootThreadId"] != id.to_string() {
        return Err(Error::Invalid("not_root_thread"));
    }
    Ok(Json(
        json!({"items":store::list(&s.pool,u,Some(id)).await?}),
    ))
}
/// Accept a question once and return its asynchronous run identity.
pub async fn send(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Send>,
) -> Result<(StatusCode, Json<Value>)> {
    let run = service::send(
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
pub async fn run_view(s: &AppState, u: Uuid, thread: Uuid, id: Uuid) -> Result<Value> {
    store::view(&s.pool, u, thread).await?;
    let mut view = store::run_views(&s.pool, thread)
        .await?
        .into_iter()
        .find(|v| v["id"] == id.to_string())
        .ok_or(Error::NotFound)?;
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
pub async fn get_run(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Request cancellation and return the current state.
pub async fn stop(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    service::stop(&s, u, thread, id).await?;
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Retry an eligible failed question without inserting another user message.
pub async fn retry(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
    Json(i): Json<Retry>,
) -> Result<(StatusCode, Json<Value>)> {
    let new = service::retry(&s, u, thread, id, i.request_key).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(run_view(&s, u, thread, new).await?),
    ))
}
/// Save an existing in-memory result again, without accepting client-authored model output.
pub async fn save(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    store::view(&s.pool, u, thread).await?;
    workers::conversations::save(&s, u, thread, id).await?;
    Ok(Json(run_view(&s, u, thread, id).await?))
}
/// Subscribe to coalesced snapshots; reconnecting always sends the latest complete display snapshot.
pub async fn events(
    State(s): State<AppState>,
    User(u): User,
    Path((thread, id)): Path<(Uuid, Uuid)>,
) -> Result<Sse<impl futures::Stream<Item = std::result::Result<Event, Infallible>>>> {
    let mut receiver = s.runs.get(id).await.map(|live| live.updates.subscribe());
    let initial = run_view(&s, u, thread, id).await?;
    let stream = async_stream::stream! {
        yield Ok(Event::default().event("run.snapshot").data(initial.to_string()));
        if let Some(ref mut receiver)=receiver {
            while receiver.changed().await.is_ok(){
                // Deletion invalidates existing subscriptions as well as new requests.
                if store::view(&s.pool,u,thread).await.is_err(){yield Ok(Event::default().event("thread.deleted").data("{}"));break;}
                let value=receiver.borrow_and_update().clone();
                let terminal=matches!(value["status"].as_str(),Some("succeeded"|"failed"|"cancelled"|"interrupted"));
                yield Ok(Event::default().event("run.snapshot").data(value.to_string()));
                if terminal{break;}
            }
        }
    };
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}
