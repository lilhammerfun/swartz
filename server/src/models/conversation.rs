//! Per-run conversation input and states; mutable project background is resolved at execution.
use rig::message::Message;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Fixed conversation input excludes credentials and project background.
/// Retries preserve the original question and history while the worker reads current project settings.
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

/// Prefix only the first branch question for the model. The reading view already
/// shows the origin separately and removes exactly this prefix from that message.
pub fn passage_prefix(quote: &str) -> String {
    format!("Selected passage:\n{quote}\n\nMy question:\n")
}

/// Only root conversations own project membership; subthreads follow their root automatically.
pub fn require_root_membership(thread: Uuid, root: Uuid) -> crate::models::Result<()> {
    if thread != root {
        return Err(crate::models::Error::Invalid("project_requires_root"));
    }
    Ok(())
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

    /// A subthread cannot acquire an independent project that disagrees with its root.
    #[test]
    fn project_membership_belongs_to_root() {
        let root = uuid::Uuid::new_v4();
        assert!(super::require_root_membership(root, root).is_ok());
        assert!(matches!(
            super::require_root_membership(uuid::Uuid::new_v4(), root),
            Err(crate::models::Error::Invalid("project_requires_root"))
        ));
    }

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
