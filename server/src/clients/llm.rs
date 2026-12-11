//! Use Rig's catalog and registered provider protocols; the caller must supply an account key.
use crate::models::{Error, Result, conversation::RunInput};
use rig::{
    AgentBuilder,
    catalog::Catalog,
    message::Message,
    providers::registry::{ConnectOptions, ProviderId},
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

/// Reject catalog-only or subscription providers that cannot use the current API-key contract.
pub fn validate_provider(provider: &str) -> Result<()> {
    let id = ProviderId::catalog(provider).ok_or(Error::Invalid("unsupported_provider"))?;
    if !id.is_registered() || !id.requires_credential() || provider == "chatgpt" {
        return Err(Error::Invalid("unsupported_provider"));
    }
    Ok(())
}
/// Derive provider choices from the installed Catalog instead of duplicating a vendor registry.
pub fn providers() -> Vec<Value> {
    Catalog::builtin()
        .iter()
        .map(|m| m.provider.vendor())
        .filter(|p| validate_provider(p).is_ok())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|id| json!({"id":id,"label":id}))
        .collect()
}
/// Offer directory model IDs while keeping actual account entitlement a provider decision.
pub fn models(provider: &str) -> Vec<Value> {
    Catalog::builtin()
        .iter()
        .filter(|m| m.provider.vendor() == provider)
        .map(|m| json!({"id":m.id,"label":m.id}))
        .collect()
}
/// Prepare an independent agent stream; explicit API keys disable environment credential fallback.
pub fn stream(
    input: &RunInput,
    background: Option<&str>,
    key: String,
    http: impl rig::http_client::HttpClientExt + 'static,
) -> Result<rig::agent::StreamingResult> {
    validate_provider(&input.provider_id)?;
    let reference = format!("{}/{}", input.provider_id, input.model_id);
    let model = Catalog::builtin()
        .connect_with(
            reference.as_str(),
            ConnectOptions::new().api_key(key).http(http),
        )
        .map_err(|_| Error::Invalid("unsupported_model"))?;
    let mut builder = AgentBuilder::new(model);
    if let Some(background) = background {
        builder = builder.preamble(background);
    }
    let agent = builder.build();
    let history: Vec<Message> = input
        .history
        .iter()
        .cloned()
        .map(serde_json::from_value)
        .collect::<std::result::Result<_, _>>()
        .map_err(anyhow::Error::from)?;
    let prompt: Message =
        serde_json::from_value(input.prompt.clone()).map_err(anyhow::Error::from)?;
    Ok(agent.prompt(prompt).history(history).stream())
}

/// A provider rejecting a request before generation differs from an unknown transport outcome.
pub fn definitely_rejected(error: &rig::completion::PromptError) -> bool {
    let status = match error {
        rig::completion::PromptError::Provider(error) => error.report().http_status,
        rig::completion::PromptError::Report(report) => report.http_status,
        _ => None,
    };
    matches!(status, Some(400 | 401 | 403 | 404 | 422 | 429))
}

#[cfg(test)]
mod tests {
    //! Verify the local retry classification without provider or network access.
    use super::definitely_rejected;

    /// A transport timeout stays unknown; a definite provider rejection before output permits retry.
    #[test]
    fn distinguish_rejection_from_unknown_transport() {
        use rig::{
            completion::PromptError,
            error::{ErrorKind, ErrorReport},
        };
        for status in [400, 401, 403, 404, 422, 429] {
            let error = PromptError::Report(
                ErrorReport::new(ErrorKind::ProviderResponse, "fixture").with_http_status(status),
            );
            assert!(definitely_rejected(&error));
        }
        for status in [408, 500, 502, 503] {
            let error = PromptError::Report(
                ErrorReport::new(ErrorKind::ProviderResponse, "fixture").with_http_status(status),
            );
            assert!(!definitely_rejected(&error));
        }
        assert!(!definitely_rejected(&PromptError::Report(
            ErrorReport::new(ErrorKind::Timeout, "fixture")
        )));
    }
}
