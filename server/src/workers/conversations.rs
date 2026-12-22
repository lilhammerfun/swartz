//! Own asynchronous execution and latest-value subscriptions in the existing
//! Tokio process. Only PostgreSQL decides what work can be resumed.
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{Outcome, RunKey},
    },
    services::conversations::{self, Progress},
    storage::conversations as store,
};
use futures::FutureExt;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::{Mutex, Notify, mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Apply one instruction to the current attempt. A steer also resumes a paused run.
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub(crate) enum Action {
    Pause,
    Resume,
    Steer { text: String },
}

/// One in-flight HTTP request. Dropping the acknowledgement signals a lost race.
pub(crate) struct Control {
    /// Validated instruction from the thread owner.
    pub action: Action,
    /// Sent only when the resumed or paused checkpoint is durable.
    pub committed: oneshot::Sender<()>,
}

/// Disposable signals. PostgreSQL owns accepted inputs, approvals and tool progress.
pub struct LiveRun {
    /// Immutable identities checked at admission or reloaded at startup.
    pub(crate) key: RunKey,
    /// A reply has committed. The driver must read it from PostgreSQL.
    pub(crate) resume: Notify,
    /// Held through acknowledgement so concurrent instructions never queue.
    control: Mutex<mpsc::Sender<Control>>,
    /// The user requested another attempt at just the pending database operation.
    retry: Notify,
    /// Cancellation after a committed thread or project deletion.
    cancel: CancellationToken,
    /// Slow or disconnected readers never block model execution.
    pub updates: watch::Sender<Value>,
}

impl LiveRun {
    /// Hand off a single instruction to the driver. A closed driver, another
    /// instruction or an outstanding approval leaves the client's draft intact.
    pub(crate) async fn control(&self, action: Action) -> Result<()> {
        let conflict = || Error::Conflict("run_control_unavailable");
        let sender = self.control.try_lock().map_err(|_| conflict())?;
        let (committed, waiting) = oneshot::channel();
        sender
            .try_send(Control { action, committed })
            .map_err(|_| conflict())?;
        waiting.await.map_err(|_| conflict())
    }

    /// Coalesce transient text and tool progress. Only the stored preview
    /// published after commit may expose an actionable question.
    pub(crate) fn publish(&self, output: &Outcome) {
        let mut snapshot = output.live_activity();
        snapshot["id"] = json!(self.key.id);
        snapshot["threadId"] = json!(self.key.thread);
        snapshot["status"] = json!("running");
        snapshot["partialOutput"] = json!([output.text]);
        if let Some(start) = output.reasoning_started {
            snapshot["reasoningActive"] = json!(true);
            snapshot["reasoningMs"] = json!(
                output.activity.reasoning_ms.unwrap_or_default()
                    + start.elapsed().as_millis() as u64
            );
        }
        snapshot["revision"] = json!(output.revision);
        snapshot["canRetry"] = json!(false);
        snapshot["questions"] = json!({});
        self.updates.send_replace(snapshot);
    }

    /// Retry only the supplied transaction or recovery read, never next_step,
    /// inference or tool execution. The failed transaction drops before waiting.
    /// Authorization, stale versions and other business failures must propagate.
    pub(crate) async fn storage<T, F: Future<Output = Result<T>> + Send>(
        &self,
        operation: impl Fn() -> F,
    ) -> Result<T> {
        loop {
            match operation().await {
                Err(error @ (Error::Storage(_) | Error::Internal(_))) => {
                    tracing::error!(run_id=%self.key.id,%error,"Could not persist or restore conversation step");
                    self.updates.send_modify(|snapshot| {
                        snapshot["questions"] = json!({});
                        snapshot["saveFailed"] = json!(true);
                        snapshot["status"] = json!("saving");
                    });
                    self.retry.notified().await;
                }
                result => return result,
            }
        }
    }

    /// The response to Retry save follows the next storage attempt. No
    /// client-supplied output or operation can be substituted for the pending one.
    pub(crate) async fn retry_save(self: Arc<Self>) -> Result<()> {
        if !self.updates.send_if_modified(|view| {
            if view["saveFailed"] != true {
                return false;
            }
            view["saveFailed"] = json!(false);
            true
        }) {
            return Err(Error::Conflict("result_unavailable"));
        }
        let mut result = self.updates.subscribe();
        self.retry.notify_one();
        drop(self);
        result
            .changed()
            .await
            .map_err(|_| Error::Conflict("result_unavailable"))
    }
}

/// One executor per admitted attempt, independent of how many clients are watching.
#[derive(Default)]
pub struct Runs {
    /// Entries are released after the terminal transaction.
    entries: Mutex<HashMap<Uuid, Arc<LiveRun>>>,
}

impl Runs {
    /// Subscribing cannot start or replay work.
    pub async fn get(&self, id: Uuid) -> Option<Arc<LiveRun>> {
        self.entries.lock().await.get(&id).cloned()
    }

    /// Deleting the owner also wakes a failed save so cancellation wins.
    pub async fn cancel(&self, id: Uuid) {
        if let Some(run) = self.get(id).await {
            run.cancel.cancel();
            run.retry.notify_one();
        }
    }
}

/// Restore the single executor's active slots before starting HTTP service.
/// An unknown in-flight outcome is classified, never silently dispatched twice.
pub async fn recover(state: &AppState) -> Result<()> {
    for key in store::unfinished(&state.pool).await? {
        spawn(state.clone(), key).await;
    }
    Ok(())
}

/// Register before dispatch so admission, recovery and a concurrent reply
/// cannot start two drivers for the same attempt.
pub(crate) async fn spawn(state: AppState, key: RunKey) {
    let mut entries = state.runs.entries.lock().await;
    if entries.contains_key(&key.id) {
        return;
    }
    let (updates, _) = watch::channel(json!({"id":key.id,"threadId":key.thread,"revision":0}));
    let (control, controls) = mpsc::channel(1);
    let live = Arc::new(LiveRun {
        key,
        control: Mutex::new(control),
        resume: Notify::new(),
        retry: Notify::new(),
        cancel: CancellationToken::new(),
        updates,
    });
    entries.insert(key.id, live.clone());
    drop(entries);
    tokio::spawn(async move {
        let mut output = Outcome::default();
        let execution = std::panic::AssertUnwindSafe(execute(&state, &live, &mut output, controls))
            .catch_unwind()
            .await;
        match execution {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                tracing::warn!(run_id=%key.id,%error,"Conversation stopped before completion");
                output.error = Some(error.to_string());
            }
            Err(_) => output.error = Some("interrupted".into()),
        }
        // Preserve Rig's own counters when accounting is unavailable. A cancelled
        // stream may have stopped before its final usage event was delivered.
        match crate::storage::usage::chat_total(&state.pool, key.user, key.id).await {
            Ok(Some(mut counts)) => {
                if live.cancel.is_cancelled() || output.error.as_deref() == Some("interrupted") {
                    counts["partial"] = json!(true);
                }
                output.activity.usage = Some(counts);
            }
            Ok(None) => {}
            Err(error) => tracing::warn!(run=%key.id,%error,"Could not load task token totals"),
        }
        output.activity.paused = false;
        for tool in &mut output.activity.tools {
            if tool.status == "running" {
                tool.status = "interrupted".into();
            }
        }
        let result = live
            .storage(|| async {
                conversations::complete(&state, key.user, key.thread, key.id, &output).await
            })
            .await;
        if let Err(error) = result {
            tracing::error!(run_id=%key.id,%error,"Conversation finalization rejected");
        }
        // A failed read after commit must not submit the operation again.
        // Clients reconnect to the persisted view if the stream closes early.
        if let Ok(view) = store::run_view(&state.pool, key.thread, key.id).await {
            live.updates.send_replace(view);
        }
        state.runs.entries.lock().await.remove(&key.id);
    });
}

/// Each wakeup reloads the authoritative checkpoint. No model, transaction,
/// credential or tool future is retained while an owner considers a draft.
async fn execute(
    state: &AppState,
    live: &LiveRun,
    output: &mut Outcome,
    mut controls: mpsc::Receiver<Control>,
) -> Result<()> {
    let key = live.key;
    loop {
        let saved = live
            .storage(|| async {
                let mut db = state.pool.acquire().await?;
                store::execution(&mut db, key, false).await
            })
            .await?;
        *output = saved.output()?;
        if saved.status == "cancelling" || live.cancel.is_cancelled() {
            output.error = Some("cancelled".into());
            return Ok(());
        }
        if saved.status != "running" || saved.in_flight {
            output.error = Some("interrupted".into());
            return Ok(());
        }
        let (Ok(checkpoint), Ok(input)) = (saved.restore(), Deserialize::deserialize(&saved.input))
        else {
            output.error = Some("interrupted".into());
            return Ok(());
        };
        let pending = saved.questions != json!({});
        drop(saved);
        if pending {
            drop(checkpoint);
            drop(input);
            let view = live
                .storage(|| store::run_view(&state.pool, key.thread, key.id))
                .await?;
            let waiting = view["status"] == "running" && view["questions"] != json!({});
            live.updates.send_replace(view);
            if waiting {
                tokio::select! {
                    _ = live.resume.notified() => {},
                    _ = live.cancel.cancelled() => {},
                    // A question may have committed while a control was in transit.
                    _ = controls.recv() => {},
                }
            }
            continue;
        }
        live.publish(output);
        let progress = tokio::select! {
            biased;
            _ = live.cancel.cancelled() => {
                output.error = Some("cancelled".into());
                return Ok(());
            }
            result = conversations::generate(state, live, &input, checkpoint, output, &mut controls) => result?,
        };
        if matches!(progress, Progress::Finished) {
            return Ok(());
        }
    }
}
