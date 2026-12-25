//! Public file metadata and accepted prompt and note image formats.
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A stable reference to an immutable original. No bucket credentials are exposed.
#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub(crate) struct File {
    /// Owner-authorized object identifier.
    pub id: Uuid,
    /// User-visible filename, never a local path.
    pub name: String,
    /// Verified raster format or UTF-8 plain text.
    pub mime: String,
    /// Encoded size in bytes before any transport encoding.
    pub size: i64,
}

/// Only raster image formats supported by both the prompt and the editor are accepted.
pub(crate) fn image_type(data: &[u8]) -> Option<&'static str> {
    infer::get(data)
        .map(|t| t.mime_type())
        .filter(|m| matches!(*m, "image/png" | "image/jpeg" | "image/webp" | "image/gif"))
}
