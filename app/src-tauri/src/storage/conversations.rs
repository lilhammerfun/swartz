//! Store chat properties and UI message identities in Rig asides and project Conversation into UI data.
//! rig-memory owns the format, append writes and restoration; this module keeps no second message store.

use crate::models::conversations::*;
use chrono::{DateTime, SecondsFormat, Utc};
use rig::{
    conversation::{Aside, Author, Conversation, EntryRef, MessageId, TurnEnd},
    message::{AssistantContent, Message, UserContent},
};
use serde::{Deserialize, Serialize};

const CHAT: &str = "swartz.chat";
const MESSAGE: &str = "swartz.message";

/// UI message identity without duplicated body, attachments or quoted source text.
#[derive(Serialize, Deserialize)]
struct MessageIdentity {
    /// Original identity from import or user submission.
    id: String,
    /// Original submission time.
    created_at: String,
    /// Whether the canonical text uses the Swartz attachment-and-quote JSON envelope.
    source: bool,
    /// Keep start-learning in model history without displaying a fabricated user question.
    hidden: bool,
}

/// Generate frontend-compatible UTC timestamps for chat metadata and new messages.
pub(crate) fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Validate business IDs using Rig's log-name rules instead of treating UI input as a path.
pub(crate) fn validate_id(id: &str) -> Result<(), String> {
    if !id.starts_with("chat-") || id.len() > 128 {
        return Err("Invalid conversation ID.".into());
    }
    rig_memory::check_log_name(id).map_err(|e| e.to_string())
}

/// Read restored chat metadata; agents belonging to other plugins return None.
pub(crate) fn metadata(conversation: &Conversation) -> Result<Option<ChatMetadata>, String> {
    conversation
        .asides()
        .find(|(_, a)| a.kind == CHAT)
        .map(|(_, a)| {
            serde_json::from_value(a.value.clone())
                .map_err(|e| format!("Could not read conversation metadata: {e}"))
        })
        .transpose()
}

/// Replace one aside and let the kernel save it; chat metadata never reaches the model.
pub(crate) fn save_metadata(
    conversation: &mut Conversation,
    meta: &ChatMetadata,
) -> Result<(), String> {
    let existing = conversation
        .asides()
        .find(|(_, a)| a.kind == CHAT)
        .map(|(id, _)| id);
    let aside = Aside::new(
        CHAT,
        Author::plugin("swartz"),
        serde_json::to_value(meta).map_err(|e| e.to_string())?,
    );
    if let Some(id) = existing {
        conversation.replace_aside(id, aside);
    } else {
        conversation.add_aside(aside);
    }
    Ok(())
}

/// Preserve original identity; hidden marks start-learning, while attachments remain in the canonical message.
pub(crate) fn stamp(
    conversation: &mut Conversation,
    entry: MessageId,
    id: &str,
    created_at: &str,
    source: bool,
    hidden: bool,
) -> Result<(), String> {
    if conversation
        .asides()
        .any(|(_, a)| a.kind == MESSAGE && a.after == Some(entry))
    {
        return Ok(());
    }
    let identity = MessageIdentity {
        id: id.into(),
        created_at: created_at.into(),
        source,
        hidden,
    };
    conversation.add_aside(
        Aside::new(
            MESSAGE,
            Author::plugin("swartz"),
            serde_json::to_value(identity).map_err(|e| e.to_string())?,
        )
        .after(Some(entry)),
    );
    Ok(())
}

/// Locate the current canonical entry by its original UI identity, including hidden learning events.
pub(crate) fn message_position(
    conversation: &Conversation,
    business_id: &str,
) -> Result<Option<usize>, String> {
    for (_, aside) in conversation
        .asides()
        .rev()
        .filter(|(_, a)| a.kind == MESSAGE)
    {
        let identity: MessageIdentity =
            serde_json::from_value(aside.value.clone()).map_err(|e| e.to_string())?;
        if identity.id == business_id
            && let Some(entry) = conversation
                .entries()
                .find(|entry| Some(entry.id) == aside.after)
        {
            return Ok(Some(entry.index));
        }
    }
    Ok(None)
}

/// Encode the submitted question using the existing attachment and original-quote snapshot protocol.
pub(crate) fn user_text(message: &ConversationMessage) -> String {
    if message.attachments.is_empty() && message.passage.is_none() {
        return message.text.clone();
    }
    serde_json::json!({"message": message.text, "attachments": message.attachments, "selectedPassage": message.passage}).to_string()
}

/// Convert a legacy browser record to a Rig message during the one-time native import.
pub(crate) fn import_message(message: &ConversationMessage) -> Message {
    match message.role {
        MessageRole::User => Message::user(user_text(message)),
        MessageRole::Assistant => Message::assistant(message.text.clone()),
    }
}

/// Read an entry's original submission time, or its native Rig time when no UI identity was recorded.
/// History ordering uses this metadata without converting the canonical message to a UI view.
pub(crate) fn message_created_at(
    conversation: &Conversation,
    entry: &EntryRef<'_>,
) -> Result<String, String> {
    if let Some(identity) = message_identity(conversation, entry.id)? {
        return Ok(identity.created_at);
    }
    DateTime::from_timestamp_millis(entry.made as i64)
        .map(|time| time.to_rfc3339_opts(SecondsFormat::Millis, true))
        .ok_or_else(|| "Invalid saved message time.".into())
}

/// Read the optional Swartz identity attached to a canonical Rig message.
fn message_identity(
    conversation: &Conversation,
    id: MessageId,
) -> Result<Option<MessageIdentity>, String> {
    conversation
        .asides()
        .find(|(_, aside)| aside.kind == MESSAGE && aside.after == Some(id))
        .map(|(_, aside)| {
            serde_json::from_value(aside.value.clone()).map_err(|error| error.to_string())
        })
        .transpose()
}

/// Project visible messages with stable IDs and source snapshots, excluding tool protocol and kernel stop notes.
pub(crate) fn messages(conversation: &Conversation) -> Result<Vec<ConversationMessage>, String> {
    let mut result = Vec::new();
    for entry in conversation.entries() {
        let identity = message_identity(conversation, entry.id)?;
        if identity.as_ref().is_some_and(|i| i.hidden) {
            continue;
        }
        let (role, text) = match entry.message {
            Message::User { content } if entry.is_users_own() => (
                MessageRole::User,
                content
                    .iter()
                    .filter_map(|p| match p {
                        UserContent::Text(t) => Some(t.text.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n"),
            ),
            Message::Assistant(reply) => (
                MessageRole::Assistant,
                reply
                    .content
                    .iter()
                    .filter_map(|p| match p {
                        AssistantContent::Text(t) => Some(t.text.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n"),
            ),
            _ => continue,
        };
        if text.trim().is_empty() {
            continue;
        }
        let source = identity.as_ref().is_some_and(|i| i.source);
        let (text, attachments, passage) = if source {
            let value: serde_json::Value =
                serde_json::from_str(&text).map_err(|e| e.to_string())?;
            (
                value["message"]
                    .as_str()
                    .ok_or("Invalid saved question.")?
                    .to_owned(),
                serde_json::from_value(value["attachments"].clone()).map_err(|e| e.to_string())?,
                serde_json::from_value(value["selectedPassage"].clone())
                    .map_err(|e| e.to_string())?,
            )
        } else {
            (text, Vec::new(), None)
        };
        let made = DateTime::from_timestamp_millis(entry.made as i64)
            .ok_or("Invalid saved message time.")?
            .to_rfc3339_opts(SecondsFormat::Millis, true);
        result.push(ConversationMessage {
            id: identity
                .as_ref()
                .map(|i| i.id.clone())
                .unwrap_or_else(|| format!("rig-{}", entry.id)),
            role,
            text,
            created_at: identity.map(|i| i.created_at).unwrap_or(made),
            attachments,
            passage,
        });
    }
    Ok(result)
}

/// Read only the canonical reply selected by Rig; an older reply cannot answer a new empty turn.
pub(crate) fn answer_text(
    conversation: &Conversation,
    answer: Option<MessageId>,
) -> Option<String> {
    let answer = answer?;
    let entry = conversation.entries().find(|entry| entry.id == answer)?;
    let Message::Assistant(reply) = entry.message else {
        return None;
    };
    let text = reply
        .content
        .iter()
        .filter_map(|part| match part {
            AssistantContent::Text(text) => Some(text.text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    (!text.trim().is_empty()).then_some(text)
}

/// Derive UI state from Rig turn records; append a retry input to the view only if Rig removed its message.
pub(crate) fn view(
    conversation: &Conversation,
    active: bool,
) -> Result<Option<ChatSession>, String> {
    let Some(meta) = metadata(conversation)? else {
        return Ok(None);
    };
    let mut messages = messages(conversation)?;
    let request = meta.pending.as_ref().map(|pending| {
        let (kind, user_message_id) = match &pending.input {
            TutorInput::Question { message } => {
                if !messages.iter().any(|saved| saved.id == message.id) {
                    messages.push((**message).clone());
                }
                (ChatRequestKind::Question, message.id.clone())
            }
            TutorInput::StartLearning => (ChatRequestKind::StartLearning, pending.request_id.clone()),
        };
        let error = match conversation.turns().next_back().and_then(|(_, record)| record.end) {
            Some(TurnEnd::Failed { .. }) => Some(
                "The Tutor could not complete this request. Check your model settings and API key, then retry.".into(),
            ),
            Some(TurnEnd::Answered { answer }) if answer_text(conversation, answer).is_none() => {
                Some("The model returned no text. Retry your question.".into())
            }
            _ => None,
        };
        ChatRequest {
            id: pending.request_id.clone(),
            kind,
            user_message_id,
            status: if active {
                ChatRequestStatus::Pending
            } else if error.is_some() {
                ChatRequestStatus::Error
            } else {
                ChatRequestStatus::Interrupted
            },
            options: pending.options.clone(),
            error: if active {
                None
            } else {
                error.or_else(|| Some("The request was interrupted. Retry to continue.".into()))
            },
        }
    });
    Ok(Some(ChatSession {
        id: meta.id,
        title: meta.title,
        book_id: meta.book_id,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
        draft: String::new(),
        draft_attachments: Vec::new(),
        draft_passage: None,
        messages,
        request,
    }))
}
