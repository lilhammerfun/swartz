//! Immutable per-run input and explicit run states, independent of HTTP subscriptions.
use rig::message::Message;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Fixed request context excludes credentials and survives retries without reading newer history.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunInput {
    /// Owned connection ID; each execution resolves the current account-bound key.
    pub connection_id: Uuid,
    /// Catalog provider ID fixed when the request is admitted.
    pub provider_id: String,
    /// Provider-native model ID without a provider prefix.
    pub model_id: String,
    /// Complete native-message history before this question, including inherited context.
    pub history: Vec<Value>,
    /// Persisted user message; the first subthread question includes the selected quote.
    pub prompt: Value,
}

/// Only a definite failure before any answer permits another generation attempt.
pub fn can_retry(status: &str, generated: Option<bool>, has_other_attempt: bool) -> bool {
    status == "failed" && generated == Some(false) && !has_other_attempt
}

/// Unsaved execution output is retained in memory only; no second conversation database.
pub struct Outcome {
    /// Rig turn transcript including the prompt but excluding the supplied history.
    pub messages: Vec<Message>,
    /// Accumulated answer text available for display, including partial output.
    pub text: String,
    /// Public error code containing no provider secrets; absent on success.
    pub error: Option<String>,
    /// Some(true) means generated, Some(false) means definitely not, and None means unknown.
    pub generated: Option<bool>,
}

#[cfg(test)]
mod tests {
    //! Verify when a failed generation is eligible for another attempt.
    use super::can_retry;

    /// Only a confirmed unanswered failure without a newer attempt can be retried.
    #[test]
    fn retry_requires_a_confirmed_unanswered_failure() {
        assert!(can_retry("failed", Some(false), false));
        for status in [
            "succeeded",
            "running",
            "cancelling",
            "cancelled",
            "interrupted",
        ] {
            assert!(!can_retry(status, Some(false), false));
        }
        assert!(!can_retry("failed", None, false));
        assert!(!can_retry("failed", Some(true), false));
        assert!(!can_retry("failed", Some(false), true));
    }
}
