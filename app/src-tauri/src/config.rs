//! Application settings injected into their consumers during desktop startup.
//! These limits control local context preparation; user model credentials remain in native settings.

/// Settings owned by the application rather than an individual conversation.
#[derive(Clone, Debug, Default)]
pub(crate) struct AppConfig {
    /// Input composition limits consumed by the Tutor Agent host.
    pub context: ContextConfig,
}

/// Local context limits, independent of the selected provider's token limits.
#[derive(Clone, Debug)]
pub(crate) struct ContextConfig {
    /// Maximum message count including system instructions, project facts, history and the new input.
    pub max_messages: usize,
    /// Maximum JSON-serialized message size in UTF-8 bytes; this is not a token count.
    pub max_input_bytes: usize,
}

impl Default for ContextConfig {
    /// Preserve the existing limits while giving the complete input one calculation boundary.
    fn default() -> Self {
        Self {
            max_messages: 64,
            max_input_bytes: 120_000,
        }
    }
}

impl ContextConfig {
    /// Reject unusable limits before starting the Agent thread.
    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.max_messages == 0 || self.max_input_bytes == 0 {
            return Err("Context message and byte limits must be greater than zero.".into());
        }
        Ok(())
    }
}
