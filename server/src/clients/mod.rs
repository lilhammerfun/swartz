//! External provider clients; no business persistence or user ownership decisions.
pub(crate) mod catalog;
pub mod github;
pub(crate) mod google;
pub(crate) mod images;
pub mod llm;
pub(crate) mod resend;
pub(crate) mod temporal;
pub(crate) mod terminal;
pub(crate) mod web;

/// Read a public resource with a byte budget even if the server omits its content length.
async fn bounded_body(response: &mut reqwest::Response, limit: usize) -> anyhow::Result<Vec<u8>> {
    anyhow::ensure!(
        response.content_length().is_none_or(|n| n <= limit as u64),
        "Response too large"
    );
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        anyhow::ensure!(bytes.len() + chunk.len() <= limit, "Response too large");
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(crate) mod cache;
pub mod files;
