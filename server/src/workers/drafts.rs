//! Temporal owns the lifetime and controls of one book commission. Activities
//! exchange identifiers and public error codes only. Paid work has one attempt,
//! then the workflow inspects durable progress before resuming a lost worker.
use crate::{
    AppState,
    clients::temporal,
    models::{Error, drafting::Step},
    services::drafting,
    storage::textbooks::drafts,
};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use temporalio_common::{RetryPolicy, error::TimeoutType};
use temporalio_macros::{activities, workflow, workflow_methods};
use temporalio_sdk::{
    ActivityOptions, Runtime, SyncWorkflowContext, Worker, WorkerOptions, WorkflowContext,
    WorkflowContextView, WorkflowResult,
    activities::{ActivityContext, ActivityError},
    runtime::worker_tuner::{FixedSizeSlotSupplier, TunerHolder},
};
use uuid::Uuid;

/// A retry acknowledges a specific failure. Replaying a button press must
/// never authorize a second billable attempt after a later failure.
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Command {
    Pause,
    Resume,
    Cancel,
    Retry { failure: u32 },
    Prioritize { chapter: Uuid },
}

/// Workflow query result for the live textbook status. Prose stays in PostgreSQL.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Teaching operation in flight or about to start after a pause.
    pub step: Option<Step>,
    /// Suspend at the next boundary without discarding the current response.
    pub paused: bool,
    /// Stop at the next boundary and release the writer.
    pub cancelling: bool,
    /// Preferred chapter, subject to its earlier prerequisites.
    pub priority: Option<Uuid>,
    /// A safe public error code when an attempt needs the learner's decision.
    pub error: Option<String>,
    /// Monotonic identifier of this decision within this workflow.
    pub failure: u32,
    /// Sections with finished prose, including preserved published sections.
    pub completed: usize,
    /// Scope of the approved outline, including chapter introductions.
    pub total: usize,
}

/// A deterministic workflow with one active model request at a time.
#[workflow]
#[derive(Default)]
pub struct TextbookDraft {
    /// Changes are replayed from signals and small activity results.
    progress: Progress,
}

#[workflow_methods]
impl TextbookDraft {
    /// Inspect again after every attempt, including a lost completion. A changed
    /// document revision means the author already saved its result. Otherwise
    /// automatically resume lost workers and leave provider failures to the learner.
    #[run]
    pub async fn run(ctx: &mut WorkflowContext<Self>, id: Uuid) -> WorkflowResult<()> {
        let read = ActivityOptions::start_to_close_timeout(Duration::from_secs(30));
        let mut write = ActivityOptions::start_to_close_timeout(Duration::from_secs(30 * 60));
        write.retry_policy = Some(RetryPolicy::builder().maximum_attempts(1).build());
        write.heartbeat_timeout = Some(Duration::from_secs(20));
        let mut interrupted = None;
        loop {
            let (stop, priority) = ctx.state(|s| (s.progress.cancelling, s.progress.priority));
            if stop {
                ctx.execute_activity(Author::stop, id, read.clone()).await?;
                return Ok(());
            }
            let Some((revision, step, completed, total)) = ctx
                .execute_activity(Author::inspect, (id, priority), read.clone())
                .await?
            else {
                return Ok(());
            };
            ctx.state_mut(|s| {
                let p = &mut s.progress;
                p.step = Some(step);
                p.completed = completed;
                p.total = total;
                if let Some((attempt, error)) = interrupted.take()
                    && revision == attempt
                {
                    p.error = Some(error);
                    p.failure += 1;
                }
            });
            if ctx.state(|s| s.progress.paused || s.progress.error.is_some()) {
                ctx.wait_condition(|s| {
                    s.progress.cancelling || (!s.progress.paused && s.progress.error.is_none())
                })
                .await?;
                continue;
            }
            if ctx.state(|s| s.progress.cancelling || s.progress.priority != priority) {
                continue;
            }
            let result = ctx
                .execute_activity(Author::execute, (id, revision, step), write.clone())
                .await;
            match result {
                Ok(None) if step == Step::Publish => return Ok(()),
                Ok(None) => {}
                // A lost worker may already have committed its step. Inspect again
                // before spending, honoring pending pause/cancel signals. Preserve
                // replay of histories that already waited for a manual retry.
                Ok(Some(error))
                    if error == "execution_interrupted" && ctx.patched("resume-lost-author") => {}
                Err(error)
                    if error.as_timeout().is_some_and(|timeout| {
                        timeout.timeout_type() == TimeoutType::Heartbeat
                    }) && ctx.patched("resume-lost-author") => {}
                Ok(Some(error)) => interrupted = Some((revision, error)),
                Err(_) => interrupted = Some((revision, "execution_interrupted".to_owned())),
            }
        }
    }

    /// The reader can close the page between commands. Repeated signals are harmless.
    #[signal]
    pub fn control(&mut self, _ctx: &mut SyncWorkflowContext<Self>, command: Command) {
        let p = &mut self.progress;
        match command {
            Command::Pause => p.paused = true,
            Command::Resume => p.paused = false,
            Command::Cancel => p.cancelling = true,
            Command::Prioritize { chapter } => p.priority = Some(chapter),
            Command::Retry { failure } if p.failure == failure && p.error.is_some() => {
                p.error = None;
                p.paused = false;
            }
            Command::Retry { .. } => {}
        }
    }

    /// Return execution state without accessing the manuscript or credentials.
    #[query]
    pub fn status(&self, _ctx: &WorkflowContextView) -> Progress {
        self.progress.clone()
    }
}

/// Activity dependencies exist only on the worker. They never enter the event log.
pub struct Author {
    /// Process-scoped model transport, owner-scoped storage and provider catalog.
    state: AppState,
}

/// Return only a public application error, even for a failed database operation.
fn storage_error(error: Error) -> ActivityError {
    tracing::warn!(%error, "Draft activity could not access the working copy");
    anyhow::anyhow!("storage_unavailable").into()
}

#[activities]
impl Author {
    /// A stale scope, removed project or previously committed edition ends the
    /// commission. Stopping is idempotent and cannot undo an earlier publication.
    #[activity]
    pub async fn inspect(
        self: Arc<Self>,
        _ctx: ActivityContext,
        request: (Uuid, Option<Uuid>),
    ) -> Result<Option<(i64, Step, usize, usize)>, ActivityError> {
        let (id, priority) = request;
        let Some(work) = drafts::current(&self.state.pool, id)
            .await
            .map_err(storage_error)?
        else {
            drafts::stop(&self.state.pool, id)
                .await
                .map_err(storage_error)?;
            return Ok(None);
        };
        let total = work.draft.book.sections.len();
        let completed = work
            .draft
            .book
            .sections
            .iter()
            .filter(|s| !work.draft.needs_text(s))
            .count();
        Ok(Some((
            work.revision,
            work.draft.next(priority),
            completed,
            total,
        )))
    }

    /// A cancellation retains saved results for an explicit new commission.
    #[activity]
    pub async fn stop(
        self: Arc<Self>,
        _ctx: ActivityContext,
        id: Uuid,
    ) -> Result<(), ActivityError> {
        drafts::stop(&self.state.pool, id)
            .await
            .map_err(storage_error)
    }

    /// One provider operation or a final handoff. Heartbeats let Temporal detect
    /// a lost worker during long calls without recording any prompt or response.
    #[activity]
    pub async fn execute(
        self: Arc<Self>,
        ctx: ActivityContext,
        request: (Uuid, i64, Step),
    ) -> Result<Option<String>, ActivityError> {
        let (id, revision, step) = request;
        let operation = async {
            if step == Step::Publish {
                if let Some(work) = drafts::current(&self.state.pool, id).await? {
                    drafts::finish(&self.state.pool, work).await
                } else {
                    drafts::stop(&self.state.pool, id).await
                }
            } else {
                drafting::write(&self.state, id, revision, step).await
            }
        };
        tokio::pin!(operation);
        let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                result = &mut operation => {
                    let code = result.err().map(|error| error.to_string());
                    tracing::info!(job=%id,revision,?step,?code,"Textbook draft operation finished");
                    return Ok(code);
                }
                _ = heartbeat.tick() => { ctx.record_heartbeat(()).await?; }
                _ = ctx.cancelled() => return Ok(Some("execution_interrupted".into())),
            }
        }
    }
}

/// Deliver committed starts and scope withdrawals. Scheduling and replay
/// belong to Temporal. A lost acknowledgement is safe with a stable workflow ID.
async fn deliver(state: &AppState) {
    let mut tick = tokio::time::interval(Duration::from_secs(2));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tick.tick().await;
        let requests = match drafts::undelivered(&state.pool).await {
            Ok(requests) => requests,
            Err(error) => {
                tracing::warn!(%error,"Cannot read textbook commissions");
                continue;
            }
        };
        for (id, request) in requests {
            if let Err(error) = temporal::deliver(state, id, request).await {
                tracing::warn!(job=%id,?request,%error,"Cannot deliver textbook workflow request");
            } else if let Err(error) = drafts::delivered(&state.pool, id, request).await {
                tracing::warn!(job=%id,?request,%error,"Cannot acknowledge textbook workflow request");
            }
        }
    }
}

/// Run an independent SDK worker. Use the SDK's own activity slots to bound
/// model concurrency across books. This process never takes the web executor lock.
pub async fn run(state: AppState, shutdown: impl Future<Output = ()>) -> anyhow::Result<()> {
    let config = state
        .config
        .temporal
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Missing SWARTZ_TEMPORAL_ADDRESS"))?;
    let runtime = Runtime::from_current_tokio(Default::default())?;
    let client = temporal::client(&state).await?.clone();
    let tuner = TunerHolder::builder()
        .workflow_task_slot_supplier(FixedSizeSlotSupplier::new(32))
        .activity_task_slot_supplier(FixedSizeSlotSupplier::new(4))
        .local_activity_task_slot_supplier(FixedSizeSlotSupplier::new(1))
        .nexus_task_slot_supplier(FixedSizeSlotSupplier::new(1))
        .build();
    let options = WorkerOptions::new(config.queue.clone())
        .tuner(tuner)
        .register_workflow::<TextbookDraft>()?
        .register_activities(Author {
            state: state.clone(),
        })
        .build();
    let worker = Worker::new(&runtime, client, options)?;
    tracing::info!(queue=%config.queue,"Textbook authoring worker started");
    tokio::select! {
        result = worker.run_until(shutdown) => result?,
        _ = deliver(&state) => unreachable!(),
    }
    Ok(())
}
