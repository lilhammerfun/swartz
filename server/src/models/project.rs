//! A project owns one collection of notes and the shared background of its chats.
use serde::Serialize;
use uuid::Uuid;

/// A project groups notes and root chats and supplies its current background to each model call.
/// Background is mutable configuration, not conversation history or a versioned snapshot.
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    /// Stable project identity; renaming does not change chat membership.
    pub id: Uuid,
    /// Editable nonempty project name; names need not be unique.
    pub title: String,
    /// True only while a starter project is waiting for its first naming request.
    pub auto_name: bool,
    /// Shared model instructions; an empty string means no additional background.
    pub background: String,
    /// Show the first reply beneath a question in a chat or textbook discussion.
    pub show_answer_preview: bool,
    /// Maximum rendered lines per reply, retained while previews are disabled.
    pub answer_preview_lines: i32,
}
