//! Own background Rig streams, cancellation, bounded live snapshots and retryable result persistence.
use crate::models::learning::Reply;
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{Outcome, RunInput},
    },
    services::conversations,
    storage,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::oneshot;
use tokio::sync::{Mutex, watch};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// One current run owns its cancellation and latest display state; subscriptions are disposable.
#[derive(Clone)]
pub struct LiveRun {
    /// One-shot replies, bound to this attempt and discarded on cancellation.
    pub(crate) questions: Arc<Mutex<HashMap<Uuid, oneshot::Sender<Reply>>>>,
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
        questions: Arc::default(),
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
                    text: live.updates.borrow()["partialOutput"][0]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                    error: Some("execution_interrupted".into()),
                    ..Default::default()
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
/// Reconcile an early stop before execution and cancel only on an explicit signal.
async fn execute(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    id: Uuid,
    input: &RunInput,
    live: &LiveRun,
) -> Outcome {
    let mut output = Outcome::default();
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
    let progress = |output: &Outcome, revision: i64| {
        let mut snapshot = output.live_activity();
        snapshot["id"] = json!(id);
        snapshot["threadId"] = json!(thread);
        snapshot["status"] = json!("running");
        snapshot["partialOutput"] = json!([output.text]);
        snapshot["revision"] = json!(revision);
        snapshot["canRetry"] = json!(false);
        live.updates.send_modify(|previous| {
            if let Some(questions) = previous.get_mut("questions") {
                snapshot["questions"] = questions.take();
            }
            *previous = snapshot;
        });
    };
    tokio::select! {
        biased;
        _ = live.cancel.cancelled() => output.error = Some("cancelled".into()),
        _ = conversations::generate(state, user, thread, id, input, &mut output, progress) => {}
    }
    for tool in &mut output.activity.tools {
        if tool.status == "running" {
            tool.status = "interrupted".into();
        }
    }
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
    let view = storage::conversations::run_view(&state.pool, thread, id).await?;
    live.updates.send_replace(view);
    *pending = None;
    state.runs.entries.lock().await.remove(&id);
    Ok(())
}
