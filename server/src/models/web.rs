//! A turn records a public connection reference. Credentials stay out of the run and tool history.
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// The server selects one owned connection for both search and page reading.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "provider", content = "connectionId", rename_all = "lowercase")]
pub enum WebConnection {
    /// An existing model connection, including the active DeepSeek chat connection.
    DeepSeek(Uuid),
    /// A personal, encrypted search-only key. Replacing it changes its ID.
    Tavily(Uuid),
}
