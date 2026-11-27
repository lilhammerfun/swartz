//! Adapt Rig turn records into saved chat replies and provisional streaming updates.
//! These recipients wait for Rig log writes; they do not own another execution state machine.

use super::{EventSink, TutorEvent, TutorOutcome, TutorResult};
use super::{Reply, WindowLifetime, conversations};
use crate::{models::conversations::*, storage::conversations as store};
use rig::conversation::TurnEnd;
use rig_ecs::{prelude::*, session_log::SessionLog};
use std::collections::HashMap;

/// IPC response capability; execution status is read from Rig ActiveTurn and TurnEnd.
pub(super) struct RunReply {
    /// Window that submitted this operation.
    pub(super) owner: WindowLifetime,
    /// Business input used to identify the original question and return its view.
    pub(super) request: TutorRequest,
    /// Message boundary before this submission.
    pub(super) before: usize,
    /// Whether the UI has received its acceptance event.
    pub(super) started: bool,
    /// Last published view, used to avoid unchanged notifications.
    pub(super) published: String,
    /// Business event recipient.
    pub(super) events: EventSink,
    /// Terminal IPC reply channel.
    pub(super) reply: Reply<TutorResult>,
}

/// Replies that may be sent only after this frame's log write.
pub(super) enum ReplyAfterSave {
    List(Reply<Vec<ChatSession>>),
    Create(Entity, Reply<ChatSession>),
    Run(Entity, Box<RunReply>, TutorOutcome),
}

/// Thread-local IPC recipients and pending replies; this resource does not drive the model loop.
#[derive(Resource, Default)]
pub(super) struct PendingCalls {
    /// Operations still awaiting a terminal response to their callers.
    pub(super) active: HashMap<Entity, RunReply>,
    /// Replies awaiting this frame's session-log flush.
    pub(super) replies: Vec<ReplyAfterSave>,
}

/// Bind UI identity to new inputs and update metadata from Rig turn ends before the kernel saves the frame.
pub(super) fn finish_runs(world: &mut World) {
    world.resource_scope(|world, mut pending: Mut<PendingCalls>| {
        let mut ended = Vec::new();
        for (&agent, call) in &pending.active {
            let Some(mut conversation) = world.get_mut::<Conversation>(agent) else {
                continue;
            };
            let entry = conversation
                .entries()
                .skip(call.before)
                .find(|entry| entry.is_users_own())
                .map(|entry| entry.id);
            if let Some(entry) = entry {
                let (id, made, source, hidden) = match &call.request.input {
                    TutorInput::Question { message } => (
                        message.id.clone(),
                        message.created_at.clone(),
                        !message.attachments.is_empty() || message.passage.is_some(),
                        false,
                    ),
                    TutorInput::StartLearning => (
                        call.request.request_id.clone(),
                        store::now(),
                        false,
                        true,
                    ),
                };
                if let Err(error) =
                    store::stamp(&mut conversation, entry, &id, &made, source, hidden)
                {
                    ended.push((agent, TutorOutcome::Failed { error }));
                    continue;
                }
            }
            let end = conversation.turns().next_back().and_then(|(_, record)| record.end);
            let Some(end) = end else {
                continue;
            };
            let outcome = match end {
                TurnEnd::Answered { answer } => match store::answer_text(&conversation, answer) {
                    Some(text) => TutorOutcome::Completed { text },
                    None => TutorOutcome::Failed {
                        error: "The model returned no text. Retry your question.".into(),
                    },
                },
                TurnEnd::Failed { .. } => TutorOutcome::Failed {
                    error: "The Tutor could not complete this request. Check your model settings and API key, then retry.".into(),
                },
                TurnEnd::Stopped { .. } => TutorOutcome::Cancelled,
            };
            if let Ok(Some(mut meta)) = store::metadata(&conversation) {
                if matches!(outcome, TutorOutcome::Completed { .. }) {
                    meta.pending = None;
                }
                meta.updated_at = store::now();
                if let Err(error) = store::save_metadata(&mut conversation, &meta) {
                    ended.push((agent, TutorOutcome::Failed { error }));
                    continue;
                }
            }
            ended.push((agent, outcome));
        }
        for (agent, outcome) in ended {
            if let Some(call) = pending.active.remove(&agent) {
                pending.replies.push(ReplyAfterSave::Run(agent, Box::new(call), outcome));
            }
        }
    });
}

/// Build the current chat view; streaming text remains provisional until Rig commits it.
fn conversation_view(
    world: &mut World,
    agent: Entity,
    active: bool,
    request_id: &str,
) -> Result<ChatSession, String> {
    let mut session = store::view(
        world
            .get::<Conversation>(agent)
            .ok_or("Conversation not found.")?,
        active,
    )?
    .ok_or("Conversation not found.")?;
    if active {
        let mut query =
            world.query_filtered::<(&Partial, &ForAgent), (With<TurnCall>, Without<Settled>)>();
        if let Some(text) = query.iter(world).find_map(|(p, ForAgent(a))| {
            (*a == agent && !p.text.is_empty()).then(|| p.text.clone())
        }) {
            session.messages.push(ConversationMessage {
                id: format!("stream-{request_id}"),
                role: MessageRole::Assistant,
                text,
                created_at: session.updated_at.clone(),
                attachments: Vec::new(),
                passage: None,
            });
        }
    }
    Ok(session)
}

/// Emit acceptance, updates and terminal replies after logging; never report a failed write as persisted.
pub(super) fn publish_updates(world: &mut World) {
    let failure = world.resource::<SessionLog>().failure();
    world.resource_scope(|world, mut pending: Mut<PendingCalls>| {
        for (&agent, call) in &mut pending.active {
            if let Ok(session) = conversation_view(world, agent, true, &call.request.request_id) {
                let json = serde_json::to_string(&session).unwrap_or_default();
                if call.started && call.published == json {
                    continue;
                }
                let event = if call.started {
                    TutorEvent::Updated { session }
                } else {
                    call.started = true;
                    TutorEvent::Started {
                        request_id: call.request.request_id.clone(),
                        session,
                    }
                };
                call.published = json;
                if (call.events)(event).is_err() || failure.is_some() {
                    world.trigger(StopTurn::new(agent));
                    world.resource::<Wake>().wake();
                }
            }
        }
        for reply in std::mem::take(&mut pending.replies) {
            match reply {
                ReplyAfterSave::List(reply) => {
                    let result = failure.clone().map_or_else(
                        || conversations::list(world),
                        |e| Err(format!("Could not save conversations: {e}")),
                    );
                    let _ = reply.send(result);
                }
                ReplyAfterSave::Create(agent, reply) => {
                    let result = failure.clone().map_or_else(
                        || conversation_view(world, agent, false, ""),
                        |e| Err(format!("Could not save conversation: {e}")),
                    );
                    let _ = reply.send(result);
                }
                ReplyAfterSave::Run(agent, call, outcome) => {
                    let call = *call;
                    let result = conversation_view(world, agent, false, &call.request.request_id)
                        .map(|session| {
                            if !call.started {
                                let _ = (call.events)(TutorEvent::Started {
                                    request_id: call.request.request_id,
                                    session: session.clone(),
                                });
                            }
                            TutorResult {
                                outcome: failure
                                    .clone()
                                    .map(|e| TutorOutcome::Failed {
                                        error: format!("The response could not be saved: {e}"),
                                    })
                                    .unwrap_or(outcome),
                                session,
                            }
                        });
                    let _ = call.reply.send(result);
                }
            }
        }
    });
}
