//! A turn records a public connection reference. Credentials stay out of the run and tool history.
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// The server selects one owned connection for this turn’s web access.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "provider", content = "connectionId", rename_all = "lowercase")]
pub enum WebConnection {
    /// Provider-hosted search on this model connection, without a local fetch tool.
    Native(Uuid),
    /// An existing model connection, including the active DeepSeek chat connection.
    DeepSeek(Uuid),
    /// A personal, encrypted search-only key. Replacing it changes its ID.
    Tavily(Uuid),
}

/// Public image reference returned by a web tool. No binary payload enters chat history.
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Illustration {
    /// Absolute HTTPS address observed on the public page.
    pub url: String,
    /// Article the reader can visit to check the image in context.
    pub page: String,
    /// Author-provided description when the source includes one.
    pub alt: String,
}

/// A referenced original ready to commit alongside a private manuscript.
pub(crate) struct Original {
    /// Public provenance retained separately from the manuscript text.
    pub reference: Illustration,
    /// Verified browser-safe raster media type.
    pub mime: &'static str,
    /// Original encoded bytes, bounded before storage.
    pub data: Vec<u8>,
}
