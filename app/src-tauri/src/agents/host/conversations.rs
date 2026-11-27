//! Read, create, import and update native chat records on the AgentHost thread.
//! Rig owns the logs; prepared changes are committed only after context preparation succeeds.

use crate::agents::profiles::tutor::context::{self, PreparedContext, PreparedInput};
use crate::storage::conversations as store;
use crate::{config::ContextConfig, models::conversations::*};
use rig::conversation::Entry;
use rig::{conversation::Author, message::Message};
use rig_ecs::prelude::*;
use std::collections::HashSet;
use std::sync::Arc;

/// Resolve stable business identities on the owner thread; never expose restart-dependent Entity IDs to the UI.
pub(super) fn find_agent(world: &mut World, id: &str) -> Option<Entity> {
    let mut query = world.query::<(Entity, &AgentId)>();
    query
        .iter(world)
        .find(|(_, key)| key.0 == id)
        .map(|(entity, _)| entity)
}

/// Project all Swartz chats, excluding the kernel's initial agent without business metadata.
pub(super) fn list(world: &mut World) -> Result<Vec<ChatSession>, String> {
    let mut query = world.query::<(&Conversation, Has<ActiveTurn>)>();
    let mut sessions = Vec::new();
    for (conversation, active) in query.iter(world) {
        if let Some(session) = store::view(conversation, active)? {
            sessions.push(session);
        }
    }
    sessions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(sessions)
}

/// Create an agent with its own Conversation, preserving existing project ownership.
pub(super) fn create(world: &mut World, input: CreateChat) -> Result<Entity, String> {
    store::validate_id(&input.id)?;
    if let Some(entity) = find_agent(world, &input.id) {
        return Ok(entity);
    }
    let id = input.id.clone();
    let conversation = new_conversation(input)?;
    Ok(world.spawn((Agent, AgentId(id), conversation)).id())
}

/// Build an unattached chat from a validated identity; rejected preparation creates no saved record.
fn new_conversation(input: CreateChat) -> Result<Conversation, String> {
    if input.title.trim().is_empty() || input.title.len() > 640 {
        return Err("Enter a conversation title.".into());
    }
    let at = store::now();
    let metadata = ChatMetadata {
        id: input.id.clone(),
        title: input.title,
        book_id: input.book_id,
        created_at: at.clone(),
        updated_at: at,
        pending: None,
    };
    let mut conversation = Conversation::default();
    store::save_metadata(&mut conversation, &metadata)?;
    Ok(conversation)
}

/// Import legacy records by stable ID; the UI removes old data only after the full acknowledgement.
pub(super) fn import_legacy(world: &mut World, legacy: ChatSnapshot) -> Result<(), String> {
    if legacy.version != 1 {
        return Err("Unsupported conversation import version.".into());
    }
    let mut prepared = Vec::new();
    let mut identities = HashSet::new();
    for session in legacy.sessions {
        store::validate_id(&session.id)?;
        if !identities.insert(session.id.clone()) {
            return Err("The import contains duplicate conversation IDs.".into());
        }
        if find_agent(world, &session.id).is_some() {
            continue;
        }
        let mut conversation = rig::conversation::Conversation::default();
        let mut messages = HashSet::new();
        for message in &session.messages {
            if message.id.is_empty()
                || !messages.insert(message.id.clone())
                || message.text.trim().is_empty()
            {
                return Err(
                    "The import contains an empty message or duplicate message IDs.".into(),
                );
            }
            if message
                .passage
                .as_ref()
                .is_some_and(|quote| session.book_id.as_ref() != Some(&quote.book_id))
            {
                return Err("An imported quote belongs to a different project.".into());
            }
            if message.role == MessageRole::User {
                message.validate_question()?;
            }
            let mut entry = Entry::new(store::import_message(message));
            entry.made = Some(
                chrono::DateTime::parse_from_rfc3339(&message.created_at)
                    .map_err(|_| "Invalid imported message time.")?
                    .timestamp_millis() as u64,
            );
            let id = conversation.push(entry);
            store::stamp(
                &mut conversation,
                id,
                &message.id,
                &message.created_at,
                !message.attachments.is_empty() || message.passage.is_some(),
                false,
            )?;
        }
        let pending = session.request.as_ref().and_then(|r| {
            let input = if r.kind == ChatRequestKind::StartLearning {
                TutorInput::StartLearning
            } else {
                TutorInput::Question {
                    message: Box::new(
                        session
                            .messages
                            .iter()
                            .find(|m| m.id == r.user_message_id)?
                            .clone(),
                    ),
                }
            };
            Some(TutorRequest {
                session_id: session.id.clone(),
                target: session
                    .book_id
                    .as_ref()
                    .map(|p| ConversationTarget::Project {
                        project_id: p.clone(),
                    })
                    .unwrap_or_else(|| ConversationTarget::Unassigned {
                        conversation_id: session.id.clone(),
                    }),
                request_id: r.id.clone(),
                input,
                options: r.options.clone(),
            })
        });
        store::save_metadata(
            &mut conversation,
            &ChatMetadata {
                id: session.id.clone(),
                title: session.title,
                book_id: session.book_id,
                created_at: session.created_at,
                updated_at: session.updated_at,
                pending,
            },
        )?;
        prepared.push((session.id, conversation));
    }
    for (id, conversation) in prepared {
        world.spawn((Agent, AgentId(id), Conversation(conversation)));
    }
    Ok(())
}

/// A conversation accepted after context checks; the host can now enter Rig through Deliver.
pub(super) struct ConversationRun {
    /// Agent entity that owns this native chat; used only on its ECS thread.
    pub agent: Entity,
    /// Message count before the new input for UI identity binding and request-only history edits.
    pub before: usize,
    /// Complete checked input; its history is not another persisted conversation.
    pub context: PreparedContext,
}

/// Prepare retry edits off-world, check the full context, then commit the accepted native input.
/// Rejected inputs leave both existing logs and the conversation catalog unchanged.
pub(super) fn begin_run(
    world: &mut World,
    request: &TutorRequest,
    input: PreparedInput,
    config: &ContextConfig,
) -> Result<ConversationRun, String> {
    let book_id = match &request.target {
        ConversationTarget::Project { project_id } => Some(project_id.clone()),
        _ => None,
    };
    let title = match &request.input {
        TutorInput::Question { message } => message.text.chars().take(160).collect(),
        _ => "New chat".into(),
    };
    let agent = find_agent(world, &request.session_id);
    if agent.is_some_and(|agent| world.get::<ActiveTurn>(agent).is_some()) {
        return Err("This conversation already has an active Tutor run.".into());
    }
    // Keep retry edits and metadata detached until every preparation check succeeds.
    // Rig's clone shares message bodies and preserves the pending log changes.
    let mut conversation = match agent {
        Some(agent) => world
            .get::<Conversation>(agent)
            .ok_or("Missing conversation.")?
            .clone(),
        None => new_conversation(CreateChat {
            id: request.session_id.clone(),
            title,
            book_id: book_id.clone(),
        })?,
    };
    let mut meta = store::metadata(&conversation)?.ok_or("Missing conversation metadata.")?;
    if meta.book_id != book_id {
        return Err("This conversation belongs to a different project.".into());
    }
    if let Some(previous) = &meta.pending {
        let same = match (&previous.input, &request.input) {
            (TutorInput::Question { message: a }, TutorInput::Question { message: b }) => {
                a.id == b.id
            }
            (TutorInput::StartLearning, TutorInput::StartLearning) => true,
            _ => false,
        };
        if !same {
            return Err("Retry the unanswered question before continuing.".into());
        }
        let id = match &previous.input {
            TutorInput::Question { message } => &message.id,
            _ => &previous.request_id,
        };
        if let Some(from) = store::message_position(&conversation, id)? {
            conversation.splice(from.., [], Author::plugin("swartz-retry"));
        }
    }
    let history = match &book_id {
        Some(project_id) => project_history(world, project_id, &request.session_id, &conversation)?,
        None => conversation.messages().to_vec(),
    };
    let before = conversation.messages().len();
    let context = context::prepare(config, input, history)?;
    if before == 0
        && let TutorInput::Question { message } = &request.input
    {
        meta.title = message.text.chars().take(160).collect();
    }
    meta.pending = Some(request.clone());
    meta.updated_at = store::now();
    store::save_metadata(&mut conversation, &meta)?;
    let agent = match agent {
        Some(agent) => {
            *world
                .get_mut::<Conversation>(agent)
                .ok_or("Missing conversation.")? = conversation;
            agent
        }
        None => world
            .spawn((Agent, AgentId(request.session_id.clone()), conversation))
            .id(),
    };
    Ok(ConversationRun {
        agent,
        before,
        context,
    })
}

/// Combine canonical project messages using the existing cross-chat chronological order.
/// Message bodies retain hidden inputs and Rig protocol information; the UI projection is not involved.
fn project_history(
    world: &mut World,
    project_id: &str,
    current_id: &str,
    current: &Conversation,
) -> Result<Vec<Arc<Message>>, String> {
    let mut query = world.query::<(&AgentId, &Conversation)>();
    let mut chats = Vec::new();
    for (id, conversation) in query.iter(world) {
        if id.0 == current_id {
            continue;
        }
        if let Some(meta) = store::metadata(conversation)?
            && meta.book_id.as_deref() == Some(project_id)
        {
            chats.push((meta.created_at, meta.id, conversation));
        }
    }
    if let Some(meta) = store::metadata(current)? {
        chats.push((meta.created_at, meta.id, current));
    }
    chats.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    let mut messages = Vec::new();
    for (_, _, conversation) in chats {
        for entry in conversation.entries() {
            messages.push((
                store::message_created_at(conversation, &entry)?,
                conversation.messages()[entry.index].clone(),
            ));
        }
    }
    messages.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(messages.into_iter().map(|(_, message)| message).collect())
}
