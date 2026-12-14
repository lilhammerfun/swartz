//! Per-run conversation input and states; mutable project background is resolved at execution.
use rig::message::Message;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Capabilities fixed at admission. Missing fields in older saved runs stay disabled on retry.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RunOptions {
    /// A lesson or document discussion explicitly started in the Learning panel.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) learning_request: Option<super::learning::LearningRequest>,
    /// Restrict note tools to the authenticated user's current notebook.
    pub notebook: bool,
    /// Permit public web requests through the account's selected connection for this turn.
    pub web: bool,
    /// The selected web provider and connection ID only; old runs have no personal connection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_connection: Option<super::web::WebConnection>,
    /// Allow delegation to a separate, tool-free call on the selected model.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub subagent: bool,
    /// Allow Bash in a disposable container for this question only.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub terminal: bool,
    /// Only a level advertised by this model may override the provider default.
    pub effort: Option<rig::completion::Effort>,
}

impl RunOptions {
    /// Reject explicit overrides or saved retries that require unavailable tools.
    pub(crate) fn validate_tools(
        &self,
        supports_tools: bool,
        has_terminal: bool,
    ) -> super::Result<()> {
        if self.terminal && !has_terminal {
            return Err(super::Error::Invalid("terminal_unavailable"));
        }
        if self.uses_tools() && !supports_tools {
            return Err(super::Error::Invalid("tools_unsupported"));
        }
        Ok(())
    }

    /// Tool-enabled turns need model support and at least one follow-up after dispatch.
    pub fn uses_tools(&self) -> bool {
        self.notebook || self.web || self.subagent || self.terminal
    }
}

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
    /// Original controls, reused verbatim for explicit retries.
    #[serde(default)]
    pub options: RunOptions,
    /// Display labels only. File contents live in the native user message.
    #[serde(default)]
    pub attachments: Vec<String>,
}

/// Prefix only the first branch question for the model. The reading view already
/// shows the origin separately and removes exactly this prefix from that message.
pub fn passage_prefix(quote: &str) -> String {
    format!("Selected passage:\n{quote}\n\nMy question:\n")
}

/// Read the answer as displayed text for both quotations and short inline previews.
pub fn visible_markdown(answer: &str) -> String {
    use pulldown_cmark::{Event, Options, Parser, TagEnd};
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut visible = String::new();
    for event in Parser::new_ext(answer, options) {
        match event {
            Event::Text(text) | Event::Code(text) => visible.push_str(&text),
            Event::SoftBreak
            | Event::HardBreak
            | Event::Rule
            | Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::TableCell
                | TagEnd::Item
                | TagEnd::CodeBlock,
            ) => visible.push(' '),
            _ => {}
        }
    }
    visible
}

/// Clip the first exchange for a source link without cutting a UTF-8 character.
pub fn preview_text(text: &str, limit: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = text.chars();
    let mut preview: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        preview.push('…');
    }
    preview
}

/// Check visible passages in reading order, allowing skipped blocks but no overlap.
/// Normalize only for comparison. Browsers add whitespace between table cells and
/// the original quotation is needed for the thread and its first model request.
pub fn require_passages(answer: &str, passages: &[String]) -> crate::models::Result<()> {
    let normalize = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    let visible = normalize(&visible_markdown(answer));
    let mut remaining = visible.as_str();
    let mut skipped = false;
    for passage in passages {
        let selected = normalize(passage);
        if selected.is_empty() {
            return Err(crate::models::Error::Invalid("invalid_passage"));
        }
        let Some((before, after)) = remaining.split_once(&selected) else {
            return Err(crate::models::Error::Invalid("invalid_passage"));
        };
        skipped |= !before.trim().is_empty();
        remaining = after;
    }
    // Splitting the complete answer into several selections must not enable a fork.
    if passages.is_empty() || (!skipped && remaining.trim().is_empty()) {
        return Err(crate::models::Error::Invalid("invalid_passage"));
    }
    Ok(())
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
#[derive(Default)]
pub struct Outcome {
    /// Project with an existing plan when the turn began, including text-only models.
    pub(crate) book_project: Option<Uuid>,
    /// Validated lesson links staged by Rig for this project's successful answer.
    pub(crate) learning: Option<(
        Uuid,
        std::sync::Arc<tokio::sync::Mutex<Vec<super::learning::Coverage>>>,
    )>,
    /// Display-safe tool activity, provider accounting and source metadata for this attempt.
    pub activity: crate::models::activity::Activity,
    /// Public model text preceding a tool batch, keyed by its first call's position.
    /// Completed runs reconstruct this from their committed Rig messages.
    pub lead_ins: BTreeMap<usize, String>,
    /// Rig turn transcript including the prompt but excluding the supplied history.
    pub messages: Vec<Message>,
    /// Accumulated answer text available for display, including partial output.
    pub text: String,
    /// Public error code containing no provider secrets; absent on success.
    pub error: Option<String>,
    /// Some(true) means generated, Some(false) means definitely not, and None means unknown.
    pub generated: Option<bool>,
}

impl Outcome {
    /// Move a turn's visible text out of the answer when Rig dispatches its tools.
    /// Additional calls in the same batch have no new text to move.
    pub fn begin_tools(&mut self) {
        let text = std::mem::take(&mut self.text);
        if !text.trim().is_empty() {
            self.lead_ins.insert(self.activity.tools.len(), text);
        }
    }

    /// Active and interrupted runs do not have a committed assistant transcript yet.
    pub fn live_activity(&self) -> Value {
        let mut activity = json!(self.activity);
        if !self.lead_ins.is_empty() {
            activity["leadIns"] = json!(self.lead_ins);
        }
        activity
    }
}

#[cfg(test)]
mod tests {
    //! Verify conversation boundaries, visible turn text and retry eligibility.
    use super::can_retry;

    /// Preview limits count Unicode characters and never expose Markdown link destinations.
    #[test]
    fn short_preview_is_readable_and_bounded() {
        let text = super::visible_markdown("**几何** 📐\n\n[直觉](https://example.org)");
        assert_eq!(super::preview_text(&text, 4), "几何 📐…");
        assert_eq!(super::preview_text(&text, 10), "几何 📐 直觉");
    }

    /// Single words and cross-format passages work, including tab-separated table selections.
    #[test]
    fn follow_up_requires_a_proper_passage() {
        let check = |source: &str, part: &str| super::require_passages(source, &[part.to_owned()]);
        let answer =
            "**几何直觉**是 [正方形](https://example.org)。\n\n| n | 总和 |\n|---|---|\n| 2 | 4 |";
        for part in ["形", "几何直觉是 正方形。", "n\t总和\n2\t4"] {
            assert!(check(answer, part).is_ok());
        }
        for text in [
            "",
            " \t",
            "不在回答中",
            "https://example.org",
            answer,
            " 几何直觉是 正方形。\nn\t总和\n2\t4 ",
        ] {
            assert!(check(answer, text).is_err());
        }
        assert!(check("**Only one sentence.**", "Only one sentence.").is_err());
        assert!(check("`one`", "one").is_err());
        assert!(check("a b c", "ab").is_err());
        assert!(check("First.\n\nSecond.", "First.\n\nSecond").is_ok());
    }

    /// A batch quotes only ordered selections of this answer, even for repeated text.
    #[test]
    fn follow_up_can_skip_intervening_blocks() {
        let answer = "# Intro\n\n**Example**\n\nConclusion";
        let check = |parts: &[&str]| {
            super::require_passages(
                answer,
                &parts.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            )
        };
        assert!(check(&["Intro", "Conclusion"]).is_ok());
        assert!(check(&["Example", "Conclusion"]).is_ok());
        assert!(check(&["Conclusion", "Intro"]).is_err());
        assert!(check(&["Intro", "Intro"]).is_err());
        assert!(check(&["Intro", "", "Conclusion"]).is_err());
        assert!(check(&["Intro", "Example", "Conclusion"]).is_err());
        assert!(check(&[]).is_err());
        assert!(
            super::require_passages("same\n\nother\n\nsame", &["same".into(), "same".into()])
                .is_ok()
        );
    }

    /// Two parallel calls keep one introduction, distinct from the final answer.
    #[test]
    fn tool_batch_keeps_visible_text_once() {
        let mut output = super::Outcome {
            text: "Checking both.".into(),
            ..Default::default()
        };
        output.begin_tools();
        output.begin_tools();
        assert!(output.text.is_empty());
        output.text.push_str("Done.");
        assert_eq!(
            output.live_activity()["leadIns"],
            serde_json::json!({"0":"Checking both."})
        );
        assert_eq!(output.text, "Done.");
    }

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
