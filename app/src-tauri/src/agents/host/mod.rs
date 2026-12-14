//! Own the in-process Rig thread, route desktop commands and coordinate startup and shutdown.
//! Conversation changes and saved UI replies are implemented in the private child modules.

mod conversations;
mod replies;

use crate::agents::tutor::context::PreparedInput;
use crate::{config::ContextConfig, models::conversations::*};
use async_channel::{Receiver, Sender};
use futures::StreamExt;
use rig::{
    conversation::{Author, Entry},
    message::Message,
};
use rig_ecs::{
    model::Connection,
    prelude::*,
    session_log::{SessionLog, open_session},
};
use rig_harness::host::runner::RunnerPlugin;
use rig_memory::DirStore;
use serde::Serialize;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};
use tokio::sync::oneshot;

use replies::{PendingCalls, ReplyAfterSave, RunReply};

/// Native UI updates without ECS Entity identities or provider credentials.
#[derive(Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum TutorEvent {
    Started {
        request_id: String,
        session: ChatSession,
    },
    Updated {
        session: ChatSession,
    },
}

/// Terminal operation response and its persisted conversation view.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TutorResult {
    /// Outcome derived from Rig's turn-end record.
    pub outcome: TutorOutcome,
    /// Authoritative native messages and request view replacing the corresponding frontend projection.
    pub session: ChatSession,
}

/// Existing terminal UI protocol; Rig turn records remain the execution authority.
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum TutorOutcome {
    Completed { text: String },
    Failed { error: String },
    Cancelled,
}

/// A scoped output capability; the service does not receive a Tauri platform handle.
pub(crate) type EventSink = Arc<dyn Fn(TutorEvent) -> Result<(), String> + Send + Sync>;

type Reply<T> = oneshot::Sender<Result<T, String>>;

/// Owned inputs, configuration snapshots and reply capabilities; no ECS objects cross threads.
enum Command {
    List(Option<ChatSnapshot>, Reply<Vec<ChatSession>>),
    Create(CreateChat, Reply<ChatSession>),
    Run {
        owner: WindowLifetime,
        request: Box<TutorRequest>,
        input: PreparedInput,
        model: Connection,
        options: serde_json::Value,
        events: EventSink,
        reply: Reply<TutorResult>,
    },
    Cancel(String, String, Reply<bool>),
    CancelOwner(String),
    Shutdown,
}

/// Sendable handle for the Agent thread; Bevy App is created, used and dropped on that thread.
pub(crate) struct AgentHost {
    /// Headless command entry; Running::stream inserts each command as an ECS Done item.
    sender: Sender<Command>,
    /// Join handle only; this mutex never contains the running App.
    thread: Mutex<Option<thread::JoinHandle<()>>>,
    /// Current window lifetimes; reloading invalidates preparation as well as active turns.
    owners: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// A window lifetime captured before dependency loading, not a second Agent execution state.
pub(crate) struct WindowLifetime {
    /// Native window label used by the existing IPC ownership checks.
    label: String,
    /// Invalidated on reload or destruction; later requests receive a new marker.
    cancelled: Arc<AtomicBool>,
}

impl AgentHost {
    /// Validate context settings, start the owner thread and report failures opening saved sessions.
    pub(crate) fn new(root: PathBuf, config: ContextConfig) -> Result<Self, String> {
        config.validate()?;
        let (sender, receiver) = async_channel::unbounded();
        let (ready, started) = std::sync::mpsc::sync_channel(1);
        let thread = thread::Builder::new()
            .name("swartz-agent".into())
            .spawn(move || match build_agent_app(root, receiver, config) {
                Ok(mut app) => {
                    let _ = ready.send(Ok(()));
                    app.run();
                }
                Err(error) => {
                    let _ = ready.send(Err(error));
                }
            })
            .map_err(|e| format!("Could not start the Tutor thread: {e}"))?;
        started
            .recv()
            .map_err(|_| "The Tutor thread stopped during startup.")??;
        Ok(Self {
            sender,
            thread: Mutex::new(Some(thread)),
            owners: Mutex::new(HashMap::new()),
        })
    }

    /// Capture this window's lifetime before the service starts any asynchronous preparation.
    pub(crate) fn window_lifetime(&self, label: &str) -> Result<WindowLifetime, String> {
        let mut owners = self
            .owners
            .lock()
            .map_err(|_| "Could not access Tutor window ownership.")?;
        Ok(WindowLifetime {
            label: label.to_owned(),
            cancelled: owners
                .entry(label.to_owned())
                .or_insert_with(|| Arc::new(AtomicBool::new(false)))
                .clone(),
        })
    }

    /// Send a command with its own reply channel; a closed channel means the host has stopped.
    async fn send_command<T>(&self, make: impl FnOnce(Reply<T>) -> Command) -> Result<T, String> {
        let (reply, result) = oneshot::channel();
        self.sender
            .send(make(reply))
            .await
            .map_err(|_| "The Tutor has stopped.")?;
        result
            .await
            .map_err(|_| "The Tutor stopped before returning a result.")?
    }

    /// Load or import chats on the ECS owner thread.
    pub(crate) async fn conversations(
        &self,
        legacy: Option<ChatSnapshot>,
    ) -> Result<Vec<ChatSession>, String> {
        self.send_command(|reply| Command::List(legacy, reply))
            .await
    }
    /// Create an empty chat and wait for the frame's Rig save.
    pub(crate) async fn create(&self, input: CreateChat) -> Result<ChatSession, String> {
        self.send_command(|reply| Command::Create(input, reply))
            .await
    }
    /// Submit an operation, leaving model execution and cancellation to Rig.
    pub(crate) async fn run(
        &self,
        owner: WindowLifetime,
        request: TutorRequest,
        input: PreparedInput,
        model: Connection,
        options: serde_json::Value,
        events: EventSink,
    ) -> Result<TutorResult, String> {
        self.send_command(|reply| Command::Run {
            owner,
            request: Box::new(request),
            input,
            model,
            options,
            events,
            reply,
        })
        .await
    }
    /// Cancel by window and attempt identity, preserving existing caller ownership.
    pub(crate) async fn cancel(&self, owner: String, request: String) -> Result<bool, String> {
        self.send_command(|reply| Command::Cancel(owner, request, reply))
            .await
    }
    /// Post window-stop work without blocking UI lifecycle callbacks.
    pub(crate) fn cancel_owner(&self, owner: String) {
        // The marker itself carries no data, so relaxed ordering is sufficient.
        if let Some(cancelled) = self
            .owners
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&owner)
        {
            cancelled.store(true, Ordering::Relaxed);
        }
        let _ = self.sender.try_send(Command::CancelOwner(owner));
    }
    /// Request normal exit and wait for the final save; repeated calls are harmless.
    pub(crate) fn shutdown(&self) {
        if let Ok(mut handle) = self.thread.lock()
            && let Some(thread) = handle.take()
        {
            let _ = self.sender.try_send(Command::Shutdown);
            let _ = thread.join();
        }
    }
}

impl Drop for AgentHost {
    /// Join on managed-state destruction; explicit application shutdown normally runs first.
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Startup configuration consumed only when preparing a newly submitted input.
#[derive(Resource)]
struct ContextSettings(ContextConfig);

/// Per-run model input; Rig owns the canonical conversation and any new tool exchanges.
#[derive(Component)]
struct ModelContext {
    /// Provider request parameters from the saved connection and per-run choices.
    options: serde_json::Value,
    /// Project context override; independent conversations keep Rig's original request history.
    history: Option<Vec<Arc<Message>>>,
    /// Original chat message count, so model-call additions stay at the end.
    history_len: usize,
}

/// Build a headless App using SDK Runner without terminal signals, global logging or launcher plugins.
/// Finalize the conversation in Last, then publish IPC replies after Persist writes the frame's logs.
fn build_agent_app(
    root: PathBuf,
    incoming: Receiver<Command>,
    config: ContextConfig,
) -> Result<App, String> {
    let mut app = App::new();
    app.set_error_handler(rig_harness::error::warn)
        .add_plugins((
            TaskPoolPlugin {
                task_pool_options: rig_harness::task_pools(),
            },
            AgentPlugin,
            SessionLogPlugin,
            RunnerPlugin,
        ))
        .insert_resource(ContextSettings(config))
        .init_resource::<PendingCalls>()
        .add_observer(receive_commands)
        .add_systems(
            Update,
            stop_restored_turns.before(rig_ecs::stage::AgentLoop),
        )
        .add_systems(
            AgentPass,
            prepare_model_requests.in_set(PrepareSystems::Edit),
        )
        .add_systems(Last, replies::finish_runs.after(rig_ecs::StopTurnsOnExit))
        .add_systems(
            rig_ecs::Persist,
            replies::publish_updates.after(rig_ecs::WriteLogs),
        );
    open_session(
        app.world_mut(),
        Arc::new(DirStore::open(root).map_err(|e| e.to_string())?),
    )
    .map_err(|e| e.to_string())?;
    app.finish();
    app.cleanup();
    app.update();
    let wake = app.world().resource::<Wake>().clone();
    app.world_mut().spawn(Running::stream(
        bevy_tasks::IoTaskPool::get(),
        &wake,
        incoming.map(Some),
    ));
    Ok(app)
}

/// Take every inserted item immediately to preserve multiple commands per frame, then execute on the World owner.
fn receive_commands(
    event: On<Insert<Done<Option<Command>>>>,
    mut incoming: Query<&mut Done<Option<Command>>>,
    mut commands: Commands,
) {
    if let Ok(mut done) = incoming.get_mut(event.entity)
        && let Some(command) = done.0.take()
    {
        commands.queue(move |world: &mut World| handle_command(world, command));
    }
}

/// Restore records without silently resuming model calls; users explicitly retry interrupted desktop work.
fn stop_restored_turns(
    restored: Query<&TurnOf, Added<rig_ecs::restore::Restored>>,
    mut commands: Commands,
) {
    for turn in &restored {
        commands.trigger(StopTurn::new(turn.0));
    }
}

/// Apply prepared history to Rig's request copy and keep this run's newly appended exchanges.
/// The canonical saved conversation is never rewritten by this request-only edit.
fn prepare_model_requests(
    mut requests: Query<(&ForAgent, &mut ModelRequest), Added<Admitted>>,
    contexts: Query<&ModelContext>,
) {
    for (&ForAgent(agent), mut request) in &mut requests {
        let Ok(context) = contexts.get(agent) else {
            continue;
        };
        request.request_mut().additional_params = Some(context.options.clone());
        if let Some(base) = &context.history
            && let Some(history) = &mut request.history
        {
            let tail = history
                .entries()
                .skip(context.history_len)
                .filter_map(|entry| history.entry(entry.index))
                .collect::<Vec<_>>();
            let entries = base.iter().cloned().map(Entry::new).chain(tail);
            history.splice(.., entries, Author::plugin("swartz-context"));
        }
    }
}

/// Coordinate SDK operations and callers without implementing model retries or tool loops.
fn handle_command(world: &mut World, command: Command) {
    world.resource_scope(|world, mut pending: Mut<PendingCalls>| match command {
        Command::List(legacy, reply) => {
            let result = legacy
                .map(|old| conversations::import_legacy(world, old))
                .unwrap_or(Ok(()));
            if let Err(error) = result {
                let _ = reply.send(Err(error));
            } else {
                pending.replies.push(ReplyAfterSave::List(reply));
            }
        }
        Command::Create(input, reply) => match conversations::create(world, input) {
            Ok(entity) => pending.replies.push(ReplyAfterSave::Create(entity, reply)),
            Err(error) => {
                let _ = reply.send(Err(error));
            }
        },
        Command::Run {
            owner,
            request,
            input,
            model,
            options,
            events,
            reply,
        } => {
            let request = *request;
            if owner.cancelled.load(Ordering::Relaxed) {
                let _ = reply.send(Err(
                    "The conversation window was reloaded or closed before this request started."
                        .into(),
                ));
                return;
            }
            if pending
                .active
                .values()
                .any(|r| r.owner.label == owner.label && r.request.request_id == request.request_id)
            {
                let _ = reply.send(Err("This attempt is already running.".into()));
                return;
            }
            match start_tutor(world, &pending, &request, input, model, options) {
                Ok((agent, before)) => {
                    pending.active.insert(
                        agent,
                        RunReply {
                            owner,
                            request,
                            before,
                            started: false,
                            published: String::new(),
                            events,
                            reply,
                        },
                    );
                }
                Err(error) => {
                    let _ = reply.send(Err(error));
                }
            }
        }
        Command::Cancel(owner, request, reply) => {
            let agent = pending
                .active
                .iter()
                .find(|(_, r)| r.owner.label == owner && r.request.request_id == request)
                .map(|(e, _)| *e);
            if let Some(agent) = agent {
                world.trigger(StopTurn::new(agent));
            }
            let _ = reply.send(Ok(agent.is_some()));
        }
        Command::CancelOwner(owner) => {
            for (&agent, _) in pending.active.iter().filter(|(_, r)| {
                r.owner.label == owner && r.owner.cancelled.load(Ordering::Relaxed)
            }) {
                world.trigger(StopTurn::new(agent));
            }
        }
        Command::Shutdown => {
            world.write_message(AppExit::Success);
        }
    });
}

/// Start a prepared conversation through Rig Deliver after the host checks active desktop calls.
fn start_tutor(
    world: &mut World,
    pending: &PendingCalls,
    request: &TutorRequest,
    input: PreparedInput,
    model: Connection,
    options: serde_json::Value,
) -> Result<(Entity, usize), String> {
    if let Some(error) = world.resource::<SessionLog>().failure() {
        return Err(format!("Conversation saving has stopped: {error}"));
    }
    if let ConversationTarget::Project { project_id } = &request.target
        && pending.active.values().any(|call| matches!(
            &call.request.target, ConversationTarget::Project { project_id: active } if active == project_id
        ))
    {
        return Err("This project already has an active Tutor run.".into());
    }
    if conversations::find_agent(world, &request.session_id)
        .is_some_and(|agent| pending.active.contains_key(&agent))
    {
        return Err("This conversation already has an active Tutor run.".into());
    }
    let config = world.resource::<ContextSettings>().0.clone();
    let conversations::ConversationRun {
        agent,
        before,
        context,
    } = conversations::begin_run(world, request, input, &config)?;
    world.entity_mut(agent).insert((
        model,
        SystemPrompt(context.system_prompt),
        ModelContext {
            options,
            history: context.history,
            history_len: before,
        },
    ));
    world.trigger(Deliver::new(agent, context.prompt, DeliveryMode::Steer));
    Ok((agent, before))
}
