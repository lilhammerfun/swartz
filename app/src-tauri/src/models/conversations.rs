//! Business chat identities, inputs and views; authoritative messages and turns live in Rig Conversation.

pub(crate) mod sessions;

use crate::models::model::ModelRequestOptions;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
/// Identify the teaching scope without accepting internal model roles or provider credentials.
pub enum ConversationTarget {
    Project { project_id: String },
    Unassigned { conversation_id: String },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
/// A visible message and its submitted attachment and quote snapshots, backed by Rig messages.
pub struct ConversationMessage {
    /// Stable business identity of the message or attachment.
    pub id: String,
    /// The message's role in the learning conversation.
    pub role: MessageRole,
    /// Visible message body or the attachment's submitted text.
    pub text: String,
    /// Original creation time in RFC 3339 format.
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    /// Submitted text attachments; assistant messages have none.
    pub attachments: Vec<Attachment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    /// Original textbook quote, absent when the question has no quote.
    pub passage: Option<PassageReference>,
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
/// Roles accepted by the view and legacy import; Rust supplies system instructions.
pub enum MessageRole {
    User,
    Assistant,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
/// An uploaded text snapshot, independent of later changes to the original file.
pub struct Attachment {
    /// Stable business identity of the message or attachment.
    pub id: String,
    /// Original filename shown to the learner.
    pub name: String,
    /// Visible message body or the attachment's submitted text.
    pub text: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
/// The original textbook location and selected text, retained after textbook revisions.
pub struct PassageReference {
    /// Reader bookId, currently identifying project.id.
    pub book_id: String,
    /// Chapter containing the original quote.
    pub chapter_id: String,
    /// Section containing the original quote.
    pub section_id: String,
    /// Paragraph containing the original quote.
    pub paragraph_id: String,
    /// Textbook version at submission, starting at 1.
    pub version: u64,
    /// The actual text selected by the learner.
    pub quote: String,
}

/// One teaching input; starting learning remains a business event instead of a fabricated question.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum TutorInput {
    Question { message: Box<ConversationMessage> },
    StartLearning,
}

/// One operation submitted through Tauri; Rust loads history independently.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TutorRequest {
    /// Stable chat identity, also used as the Rig Agent log name.
    pub session_id: String,
    /// The teaching operation's project association.
    pub target: ConversationTarget,
    /// Identity of this attempt; retries use a new value.
    pub request_id: String,
    /// The new question or explicit start-learning event.
    pub input: TutorInput,
    /// Model and reasoning choices; credentials come from ModelService.
    pub options: ModelRequestOptions,
}

/// Chat properties stored as a Rig aside and excluded from model input.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMetadata {
    /// Stable chat identity, equal to the owning AgentId.
    pub id: String,
    /// Title shown in the conversation list.
    pub title: String,
    /// Associated project, absent for an independent chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub book_id: Option<String>,
    /// Initial creation time in RFC 3339 format.
    pub created_at: String,
    /// Time of the latest operation or committed message in RFC 3339 format.
    pub updated_at: String,
    /// Uncompleted business input retained for retry when Rig removes an unanswered failed question.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending: Option<TutorRequest>,
}

/// Business input kind retained in the UI projection and legacy browser import.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatRequestKind {
    /// Ordinary learner question; legacy records may omit this field.
    #[default]
    Question,
    /// Explicit request to begin learning from the project material.
    StartLearning,
}

/// UI state derived from Rig, without another persisted execution state machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatRequestStatus {
    /// The native Agent turn is still running.
    Pending,
    /// The last attempt failed and its original input can be retried.
    Error,
    /// The turn was stopped or interrupted before a complete answer.
    Interrupted,
}

/// UI request projection derived from Rig's active turn and recorded end.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    /// Identity of the current attempt.
    pub id: String,
    /// Submitted business operation; older browser records default to Question.
    #[serde(default)]
    pub kind: ChatRequestKind,
    /// State read from Rig rather than independently advanced by the UI.
    pub status: ChatRequestStatus,
    /// Original question identity; start-learning uses the attempt identity.
    pub user_message_id: String,
    /// Model options retained for retry.
    pub options: ModelRequestOptions,
    /// Actionable error without raw provider responses or credentials.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Chat view; draft fields support legacy import and UI merging and are not written to chat logs.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    /// Stable chat identity.
    pub id: String,
    /// Title shown in the list.
    pub title: String,
    /// Associated project, absent for an independent chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub book_id: Option<String>,
    /// Creation time.
    pub created_at: String,
    /// Latest update time.
    pub updated_at: String,
    /// Unsent text maintained by the frontend draft store.
    #[serde(default)]
    pub draft: String,
    /// Unsent attachment snapshots.
    #[serde(default)]
    pub draft_attachments: Vec<Attachment>,
    /// Unsent textbook quote.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft_passage: Option<PassageReference>,
    /// Committed messages projected from Rig Conversation.
    pub messages: Vec<ConversationMessage>,
    /// An uncompleted operation, absent after success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request: Option<ChatRequest>,
}

/// Previous browser persistence format, accepted only for initial import.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSnapshot {
    /// Existing browser schema version, currently 1.
    pub version: u8,
    /// Unsent Home input.
    pub home_draft: String,
    /// Unsent Home attachments.
    pub home_attachments: Vec<Attachment>,
    /// Conversations being imported.
    pub sessions: Vec<ChatSession>,
}

/// Input for an empty chat; existing identities and associations are preserved.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateChat {
    /// A chat- identity satisfying Rig's log-name rules.
    pub id: String,
    /// Title shown in the conversation list.
    pub title: String,
    /// Associated project, absent for an independent chat.
    pub book_id: Option<String>,
}

impl ConversationMessage {
    /// Validate the submitted user input once at its owning business boundary.
    pub(crate) fn validate_question(&self) -> Result<(), String> {
        if self.role != MessageRole::User
            || self.text.trim().is_empty()
            || self.text.len() > 120_000
            || self.attachments.len() > 4
            || self
                .attachments
                .iter()
                .any(|a| a.text.trim().is_empty() || a.text.len() > 20_000)
            || self.attachments.iter().map(|a| a.text.len()).sum::<usize>() > 60_000
        {
            return Err("Enter a question with valid text or Markdown attachments.".into());
        }
        Ok(())
    }
}
