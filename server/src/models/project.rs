//! A project owns one collection of notes and the shared background of its chats.
use serde::Serialize;
use uuid::Uuid;

/// A project groups notes and root chats and supplies its current background to each model call.
/// Background is mutable configuration, not conversation history or a versioned snapshot.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    /// Stable project identity; renaming does not change chat membership.
    pub id: Uuid,
    /// User-defined nonempty project name; names need not be unique.
    pub title: String,
    /// Shared model instructions; an empty string means no additional background.
    pub background: String,
}
