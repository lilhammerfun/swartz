//! Fetch public model metadata independently of account credentials and inference endpoints.
//! Rig owns decoding, vendor aliases and precedence over the facts in its built-in catalog.
use reqwest::{
    Client, StatusCode,
    header::{ETAG, HeaderValue, IF_NONE_MATCH},
};
use rig::catalog::Catalog;
use std::time::Duration;

/// Download only changed snapshots. Publish the validator with the decoded catalog so a
/// failed download or parse never prevents the next request from fetching the same revision.
pub(crate) async fn fetch(
    http: &Client,
    etag: Option<&HeaderValue>,
) -> anyhow::Result<Option<(Catalog, Option<HeaderValue>)>> {
    let mut request = http
        .get("https://models.dev/api.json")
        .timeout(Duration::from_secs(30));
    if let Some(tag) = etag {
        request = request.header(IF_NONE_MATCH, tag);
    }
    let mut response = request.send().await?;
    if response.status() == StatusCode::NOT_MODIFIED {
        return Ok(None);
    }
    anyhow::ensure!(
        response.status() == StatusCode::OK,
        "models.dev returned {}",
        response.status()
    );
    let tag = response.headers().get(ETAG).cloned();
    let bytes = super::bounded_body(&mut response, 32 * 1024 * 1024).await?;
    // Decoding the full provider directory is CPU work, independent of active chat streams.
    let catalog =
        tokio::task::spawn_blocking(move || merge(std::str::from_utf8(&bytes)?)).await??;
    Ok(Some((catalog, tag)))
}

/// Rebuild from the shipped baseline so removed external rows do not accumulate across refreshes.
pub(crate) fn merge(json: &str) -> anyhow::Result<Catalog> {
    let (fetched, skipped) = Catalog::from_models_dev(json)?;
    anyhow::ensure!(
        fetched.iter().next().is_some(),
        "models.dev returned no usable models"
    );
    tracing::debug!(
        skipped = skipped.len(),
        "Rig skipped unknown providers or unsupported catalog entries"
    );
    Ok(Catalog::builtin().with_models_dev(&fetched))
}

#[cfg(test)]
mod tests {
    //! Verify refresh behavior without network access or a model credential.
    use super::*;
    use crate::clients::llm;
    use rig::completion::Effort;

    /// The same entry must drive the picker and option validation, even for a new model ID.
    #[test]
    fn refreshed_chat_models() {
        let catalog = merge(
            r#"{"openai":{"models":{
            "new-chat":{"name":"New chat","tool_call":true,"reasoning":true,
                "reasoning_options":[{"type":"effort","values":["low","high"]}],
                "modalities":{"input":["text","image"],"output":["text"]}},
            "new-embedding":{"type":"embedding","modalities":{"input":["text"],"output":["text"]}},
            "new-image":{"modalities":{"input":["text"],"output":["image"]}},
            "new-retired":{"status":"deprecated","modalities":{"input":["text"],"output":["text"]}}
        }}}"#,
        )
        .unwrap();
        let choices = llm::models(&catalog, "openai");
        let new: Vec<_> = choices
            .iter()
            .filter(|row| row["id"].as_str().unwrap().starts_with("new-"))
            .collect();
        assert_eq!(new.len(), 1);
        assert_eq!(
            new[0],
            &serde_json::json!({"id":"new-chat","label":"New chat","tools":true,"image":true,"efforts":["low","high"]})
        );
        assert!(llm::supports_tools(&catalog, "openai", "new-chat", Some(Effort::High)).unwrap());
        assert!(llm::supports_tools(&catalog, "openai", "new-chat", Some(Effort::Medium)).is_err());
        assert!(catalog.resolve("openai/gpt-6.2-astra").is_ok());
        assert!(!llm::supports_tools(&catalog, "openai", "unlisted-gateway", None).unwrap());
    }

    /// A failed or unusable refresh must not replace the last successful snapshot.
    #[test]
    fn invalid_refresh_is_not_published() {
        assert!(merge("<html>").is_err());
        assert!(merge("{}").is_err());
    }
}
