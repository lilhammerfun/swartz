//! Own background Rig streams, cancellation, bounded live snapshots and retryable result persistence.
use crate::{
    AppState,
    clients::llm,
    models::{
        Error, Result,
        conversation::{Outcome, RunInput},
    },
    services::{connections, conversations},
    storage,
};
use futures::{FutureExt, StreamExt};
use rig::{
    agent::MultiTurnStreamItem,
    streaming::{Item, StreamEvent},
};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Instant};
use tokio::sync::{Mutex, watch};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// One current run owns its cancellation and latest display state; subscriptions are disposable.
#[derive(Clone)]
pub struct LiveRun {
    /// Cancellation signal triggered by an explicit stop or thread deletion.
    pub cancel: CancellationToken,
    /// Latest display snapshot; slow subscribers skip intermediate updates instead of queuing tokens.
    pub updates: watch::Sender<Value>,
    /// Completed output awaiting persistence; released after a successful save.
    pub pending: Arc<Mutex<Option<Outcome>>>,
}
/// Active or unsaved tasks; completed persisted tasks are removed to bound process memory.
#[derive(Default)]
pub struct Runs {
    /// Active runs and unsaved output, removed after their terminal state is persisted.
    entries: Mutex<HashMap<Uuid, LiveRun>>,
}
impl Runs {
    /// Find the current snapshot without coupling task lifetime to a subscriber.
    pub async fn get(&self, id: Uuid) -> Option<LiveRun> {
        self.entries.lock().await.get(&id).cloned()
    }
    /// Signal cancellation; an admission race is also resolved by the worker's database status check.
    pub async fn cancel(&self, id: Uuid) {
        if let Some(run) = self.get(id).await {
            run.cancel.cancel();
        }
    }
}
/// Register before spawning so subsequent stop and subscribe requests can find this run.
pub async fn spawn(state: AppState, user: Uuid, thread: Uuid, id: Uuid, input: RunInput) {
    let (updates, _) = watch::channel(
        json!({"id":id,"threadId":thread,"status":"running","partialOutput":[],"revision":0,"canRetry":false}),
    );
    let live = LiveRun {
        cancel: CancellationToken::new(),
        updates,
        pending: Arc::new(Mutex::new(None)),
    };
    state.runs.entries.lock().await.insert(id, live.clone());
    tokio::spawn(async move {
        let outcome =
            std::panic::AssertUnwindSafe(execute(&state, user, thread, id, &input, &live))
                .catch_unwind()
                .await
                .unwrap_or_else(|_| Outcome {
                    messages: vec![],
                    text: live.updates.borrow()["partialOutput"][0]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                    error: Some("execution_interrupted".into()),
                    generated: None,
                });
        *live.pending.lock().await = Some(outcome);
        if save(&state, user, thread, id).await.is_err() {
            let mut snapshot = live.updates.borrow().clone();
            snapshot["saveFailed"] = json!(true);
            snapshot["status"] = json!("saving");
            live.updates.send_replace(snapshot);
        }
    });
}
/// Drive Rig once; a dropped browser never reaches this cancellation branch.
async fn execute(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    id: Uuid,
    input: &RunInput,
    live: &LiveRun,
) -> Outcome {
    let mut output = Outcome {
        messages: vec![],
        text: String::new(),
        error: None,
        generated: None,
    };
    let status = async {
        let mut db = state.pool.acquire().await?;
        storage::conversations::run(&mut db, thread, id).await
    }
    .await;
    if status.as_ref().is_ok_and(|r| r.status == "cancelling") {
        live.cancel.cancel();
    }
    if status.is_err() {
        output.error = Some("storage_unavailable".into());
        return output;
    }
    let key = match connections::key(state, user, input.connection_id, &input.provider_id).await {
        Ok(key) => key,
        Err(_) => {
            output.error = Some("connection_unavailable".into());
            output.generated = Some(false);
            return output;
        }
    };
    // Read at execution time, including retries; never add mutable background to saved message history.
    let background = match storage::projects::background(&state.pool, user, thread).await {
        Ok(background) => background,
        Err(_) => {
            output.error = Some("storage_unavailable".into());
            output.generated = Some(false);
            return output;
        }
    };
    let mut stream = match llm::stream(
        input,
        background.as_deref(),
        key,
        rig::http_client::ReqwestClient::from(state.http.clone()),
    ) {
        Ok(s) => s,
        Err(_) => {
            output.error = Some("unsupported_model".into());
            output.generated = Some(false);
            return output;
        }
    };
    let mut revision = 0i64;
    let mut saved = Instant::now();
    let mut final_seen = false;
    loop {
        tokio::select! {
            biased;
            _=live.cancel.cancelled()=>{output.error=Some("cancelled".into());break;},
            item=stream.next()=>match item {
                Some(Ok(MultiTurnStreamItem::StreamAssistantItem(Item::Event(StreamEvent::Text{text,..}))))=>{
                    output.text.push_str(&text);output.generated=Some(true);revision+=1;
                    live.updates.send_replace(json!({"id":id,"threadId":thread,"status":"running","partialOutput":[output.text],"revision":revision,"canRetry":false}));
                    if saved.elapsed().as_secs()>=1 {if storage::conversations::progress(&state.pool,id,&output.text,revision).await.is_err(){tracing::warn!(run_id=%id,"Could not save stream progress");}saved=Instant::now();}
                },
                Some(Ok(MultiTurnStreamItem::FinalResponse(response)))=>{output.text=response.output();output.messages=response.messages;output.generated=Some(true);final_seen=true;},
                Some(Err(error))=>{if output.generated.is_none() && llm::definitely_rejected(&error) {output.generated=Some(false);} output.error=Some("provider_error".into());break;},
                None=>{if !final_seen{output.error=Some("stream_interrupted".into());}break;},
                _=>{}
            }
        }
    }
    // Transport failures remain unknown; explicit pre-generation rejections permit a user retry.
    output
}
/// Retry persistence of the existing output only; never dispatch another model call.
pub async fn save(state: &AppState, user: Uuid, thread: Uuid, id: Uuid) -> Result<()> {
    let live = state
        .runs
        .get(id)
        .await
        .ok_or(Error::Conflict("result_unavailable"))?;
    let mut pending = live.pending.lock().await;
    let outcome = pending
        .as_ref()
        .ok_or(Error::Conflict("result_unavailable"))?;
    conversations::complete(state, user, thread, id, outcome).await?;
    let view = storage::conversations::run_views(&state.pool, thread)
        .await?
        .into_iter()
        .find(|v| v["id"] == id.to_string())
        .ok_or(Error::NotFound)?;
    live.updates.send_replace(view);
    *pending = None;
    state.runs.entries.lock().await.remove(&id);
    Ok(())
}
