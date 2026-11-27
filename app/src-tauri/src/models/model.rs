//! User settings and per-run choices; provider wire conversion belongs to the client.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
/// Wire protocol used by a saved provider connection.
pub(crate) enum ApiFormat {
    #[default]
    OpenaiResponses,
}

/// User-owned settings; only native credential storage and the model client receive the complete secret value.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelConfig {
    // Settings saved before the format was explicit also used Responses.
    #[serde(default)]
    /// Saved protocol; older settings default to the Responses API.
    pub(crate) api_format: ApiFormat,
    /// Provider endpoint validated by the native model client.
    pub(crate) base_url: String,
    /// Provider model ID used when an operation has no override.
    pub(crate) model: String,
    /// Secret credential held only in native storage and connection snapshots.
    pub(crate) api_key: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
/// Reasoning effort accepted by the existing per-operation UI contract.
pub(crate) enum ReasoningEffort {
    None,
    Low,
    Medium,
    High,
    Max,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
/// Per-operation choices; missing values retain the saved model and provider defaults.
pub struct ModelRequestOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    /// Explicit model override; None uses the saved model.
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    /// Explicit effort override; None leaves reasoning at the provider default.
    pub(crate) reasoning_effort: Option<ReasoningEffort>,
}

impl ModelRequestOptions {
    /// Return the per-run model choice, or None to use the saved default.
    pub(crate) fn model(&self) -> Option<&str> {
        self.model.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::ModelRequestOptions;
    use serde_json::json;

    /// Keep provider configuration and unsupported values out of per-operation input.
    #[test]
    fn native_options_reject_invalid_effort_and_unrecognized_fields() {
        for invalid in [
            json!({"reasoningEffort": "extreme"}),
            json!({"reasoningEffort": 1}),
            json!({"model": "allowed", "baseUrl": "https://other.example"}),
            json!({"attachments": []}),
        ] {
            assert!(serde_json::from_value::<ModelRequestOptions>(invalid).is_err());
        }
    }
}
