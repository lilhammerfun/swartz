//! Per-run conversation input and states; mutable project background is resolved at execution.
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use rig::{
    AgentRun,
    message::{AssistantContent, AssistantMessage, Message},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Instant;
use uuid::Uuid;

/// Capabilities fixed at admission. Missing fields in older saved runs stay disabled on retry.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RunOptions {
    /// A lesson or document discussion explicitly started in the Learning panel.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) learning_request: Option<super::learning::LearningRequest>,
    /// Keep the selected revision stable across retries without parsing the displayed local date.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) restore_version: Option<i64>,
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
        self.web || self.subagent || self.terminal
    }
}

/// The picker identifies an object in the chat's project, never client-supplied text.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub(crate) enum Mention {
    /// A saved Library note.
    Note(Uuid),
    /// One heading in the current published textbook.
    Section(Uuid),
}

/// Labels for the original question survive edits and explicit retries.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", content = "title", rename_all = "camelCase")]
pub(crate) enum MentionLabel {
    /// The saved note title, possibly empty.
    Note(String),
    /// The section number and title at admission.
    Section(String),
}

/// Fixed conversation input excludes credentials and project background.
/// Retries preserve the original question and history while the worker reads current project settings.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunInput {
    /// Authorized workspace material captured for this turn only, including an explicit empty context.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) primary: Option<Value>,
    /// Owned connection ID; each execution resolves the current account-bound key.
    pub connection_id: Uuid,
    /// Catalog provider ID fixed when the request is admitted.
    pub provider_id: String,
    /// Provider-native model ID without a provider prefix.
    pub model_id: String,
    /// Original controls, reused verbatim for explicit retries.
    #[serde(default)]
    pub options: RunOptions,
    /// Display labels only. File contents live in the native user message.
    #[serde(default)]
    pub attachments: Vec<String>,
    /// Metadata for durable originals. Image bytes are resolved only on a provider call.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) files: Vec<crate::models::files::File>,
    /// Saved titles for the question's reference chips. Rig owns the original text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) mentions: Vec<MentionLabel>,
    /// Optional per-question anchor. The resolved excerpt lives in the session log.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) textbook: Option<super::textbook::Selection>,
}

/// Prefix only the first branch question for the model. The reading view already
/// shows the origin separately and removes exactly this prefix from that message.
pub fn passage_prefix(quote: &str) -> String {
    format!("Selected passage:\n{quote}\n\nMy question:\n")
}

/// Visit the same rendered words for answer previews, quote validation and
/// contextual reading. Block boundaries identify the surrounding prose or row
/// without exposing Markdown link destinations as selected text.
pub(crate) fn visible_blocks(answer: &str, mut visit: impl FnMut(TagEnd, &str)) {
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut block = String::new();
    // Alt text is an attribute, not a selectable text node. Counting it would
    // associate a repeated word with a different paragraph in the reader.
    let mut image_depth = 0;
    for event in Parser::new_ext(answer, options) {
        match event {
            Event::Start(Tag::Image { .. }) => image_depth += 1,
            Event::End(TagEnd::Image) => image_depth -= 1,
            _ if image_depth > 0 => {}
            Event::Text(text) | Event::Code(text) => block.push_str(&text),
            Event::SoftBreak | Event::HardBreak | Event::Rule | Event::End(TagEnd::TableCell) => {
                block.push(' ')
            }
            Event::End(
                tag @ (TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::Item
                | TagEnd::CodeBlock
                | TagEnd::TableHead
                | TagEnd::TableRow),
            ) => {
                if !block.trim().is_empty() {
                    visit(tag, &block);
                }
                block.clear();
            }
            _ => {}
        }
    }
    if !block.trim().is_empty() {
        visit(TagEnd::Paragraph, &block);
    }
}

/// Separate adjacent blocks so previews and selected phrases agree across paragraphs.
pub fn visible_markdown(answer: &str) -> String {
    let mut visible = String::new();
    visible_blocks(answer, |_, block| {
        visible.push_str(block);
        visible.push(' ');
    });
    visible
}

/// Let prose describe a post in compact lists instead of flattening code into
/// surrounding sentences. A code-only post still has a searchable preview.
pub(crate) fn markdown_preview(markdown: &str, limit: usize) -> String {
    let mut prose = String::new();
    let mut code = String::new();
    visible_blocks(markdown, |tag, block| {
        let text = if tag == TagEnd::CodeBlock {
            &mut code
        } else {
            &mut prose
        };
        text.push_str(block);
        text.push(' ');
    });
    preview_text(if prose.is_empty() { &code } else { &prose }, limit)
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

/// A selected span in the immutable visible answer, excluding layout whitespace.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct SourceRange {
    /// Inclusive UTF-16 offset, matching browser text selections.
    pub start: usize,
    /// Exclusive UTF-16 offset, independent of line wrapping and Markdown syntax.
    pub end: usize,
}

/// The primary view is supplied afresh for each support question. A book version
/// identifies what was on screen, even if background authoring has since advanced.
#[derive(Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Primary {
    /// No document is open, e.g. a project home or search result.
    None,
    /// Use the current history of the visible main chat.
    Chat { thread_id: Uuid },
    /// Read the selected saved note from the learner’s Library.
    Note {
        /// Note shown in the primary reader.
        note_id: Uuid,
        /// Last acknowledged revision of this draft.
        version: i64,
        /// Unsaved local edits visible to the learner, if autosave is pending.
        draft: Option<String>,
    },
    /// Use one section of the displayed edition.
    Section { section_id: Uuid, version: i64 },
}

/// Resolve one or more disjoint selections in a rendered document. The combined
/// quote preserves the learner's whitespace while offsets exclude layout spaces.
pub(crate) fn validate_excerpt(
    markdown: &str,
    quote: &str,
    ranges: &[SourceRange],
) -> crate::models::Result<()> {
    let source: Vec<u16> = compact(&visible_markdown(markdown))
        .encode_utf16()
        .collect();
    let mut end = 0;
    let mut selected = Vec::new();
    for range in ranges {
        if range.start < end || range.start >= range.end || range.end > source.len() {
            return Err(crate::models::Error::Invalid("invalid_passage"));
        }
        selected.extend_from_slice(&source[range.start..range.end]);
        end = range.end;
    }
    if selected.is_empty() || !selected.into_iter().eq(compact(quote).encode_utf16()) {
        return Err(crate::models::Error::Invalid("invalid_passage"));
    }
    Ok(())
}

/// Use the same units as the reader. Exclude the BOM as JavaScript whitespace.
fn compact(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_whitespace() && *c != '\u{feff}')
        .collect()
}

/// Resolve old excerpts only when the earliest and latest ordered matches agree.
/// Missing or ambiguous positions leave a readable excerpt without a guessed highlight.
pub fn infer_ranges(answer: &str, quote: &str) -> Vec<SourceRange> {
    let text = compact(&visible_markdown(answer));
    let parts: Vec<_> = quote
        .split("\n\n")
        .map(compact)
        .filter(|p| !p.is_empty())
        .collect();
    let mut matches = Vec::new();
    let mut cursor = 0;
    for part in &parts {
        let Some(offset) = text[cursor..].find(part) else {
            return vec![];
        };
        let start = cursor + offset;
        cursor = start + part.len();
        matches.push((start, cursor));
    }
    cursor = text.len();
    for (&(start, _), part) in matches.iter().zip(&parts).rev() {
        if text[..cursor].rfind(part) != Some(start) {
            return vec![];
        }
        cursor = start;
    }
    let mut units = 0;
    cursor = 0;
    matches
        .into_iter()
        .map(|(from, to)| {
            let start = units + text[cursor..from].encode_utf16().count();
            units = start + text[from..to].encode_utf16().count();
            cursor = to;
            SourceRange { start, end: units }
        })
        .collect()
}

/// Verify each supplied position against the same source that will be inherited.
/// A contiguous drag may span several blocks; separate block selections retain their gaps.
pub fn validate_ranges(
    answer: &str,
    passages: &[String],
    ranges: &[SourceRange],
) -> super::Result<()> {
    let invalid = || super::Error::Invalid("invalid_passage");
    let source: Vec<u16> = compact(&visible_markdown(answer)).encode_utf16().collect();
    let mut previous = 0;
    if ranges.is_empty() || ranges.len() != passages.len() {
        return Err(invalid());
    }
    for (passage, span) in passages.iter().zip(ranges) {
        if span.start < previous || span.end <= span.start {
            return Err(invalid());
        }
        let units = source.get(span.start..span.end).ok_or_else(invalid)?;
        if !units.iter().copied().eq(compact(passage).encode_utf16()) {
            return Err(invalid());
        }
        previous = span.end;
    }
    Ok(())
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

/// The immutable identifiers of an authorized run, shared across worker and HTTP entry points.
#[derive(Clone, Copy)]
pub(crate) struct RunKey {
    /// Authenticated account, never supplied by model arguments.
    pub user: Uuid,
    /// Owning chat or subthread.
    pub thread: Uuid,
    /// One attempt, distinct from an explicit retry.
    pub id: Uuid,
}

/// The live SDK state plus the project inputs and pending business effects
/// needed to resume it. No provider keys, sockets, tool futures or UI channels.
#[derive(Serialize, Deserialize)]
pub(crate) struct Checkpoint {
    /// Rig controls the turn budget, history, usage and partially answered batches.
    pub agent: AgentRun,
    /// Project bound on first execution. A move cannot authorize different tools mid-run.
    pub project: Option<Uuid>,
    /// Exact versions exposed to the model, updated only by this run's decisions.
    pub learning: Option<super::learning::Learning>,
    /// Initial prompt instructions. None means the run has not resolved its inputs yet.
    pub instructions: Option<String>,
    /// Validated lesson links, applied only with a successful answer.
    pub coverage: Vec<super::learning::Coverage>,
    /// Last complete project profile proposed during this turn. Saved only with the answer.
    #[serde(default)]
    pub profile: Option<String>,
    /// Pending cross-project profile, kept separate so the same turn can update both scopes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub personal_profile: Option<String>,
    /// Course proposals and job commands exclude the turn from automatic editing,
    /// independently of any progress recorded during the same turn.
    #[serde(default)]
    pub metadata_review: bool,
}

impl Checkpoint {
    /// Admission owns the frozen message prefix. Rig retains the account limit across pauses.
    pub fn new(prompt: Message, history: Vec<Arc<Message>>, turns: usize) -> Self {
        let agent = AgentRun::new(prompt).with_history(history);
        Self {
            agent: agent.max_turns(turns),
            project: None,
            learning: None,
            instructions: None,
            coverage: Vec::new(),
            metadata_review: false,
            profile: None,
            personal_profile: None,
        }
    }

    /// Use Rig's own versioned serde representation, kept separate from public snapshots.
    pub fn encode(&self) -> super::Result<Vec<u8>> {
        serde_json::to_vec(self).map_err(|e| anyhow::Error::from(e).into())
    }

    /// Unknown SDK formats must never start an unrelated replacement run.
    pub fn decode(bytes: &[u8]) -> super::Result<Self> {
        serde_json::from_slice(bytes).map_err(|e| anyhow::Error::from(e).into())
    }
}

/// A display snapshot with the final step's uncommitted data, if any.
#[derive(Default)]
pub struct Outcome {
    /// Project of a successful teaching turn eligible for automatic collection.
    pub(crate) book: Option<Uuid>,
    /// Validated lesson links staged by Rig for this project's successful answer.
    pub(crate) learning: Option<(Uuid, Vec<super::learning::Coverage>)>,
    /// Original and proposed learner profile. The original guards concurrent manual edits.
    pub(crate) profile: Option<(String, String)>,
    /// Account owner, original value and pending replacement for a successful turn.
    pub(crate) personal_profile: Option<(Uuid, String, String)>,
    /// Monotonic display revision shared by durable boundaries and coalesced deltas.
    pub(crate) revision: i64,
    /// Display-safe tool activity, provider accounting and source metadata for this attempt.
    pub activity: crate::models::activity::Activity,
    /// Public model text preceding a tool batch, keyed by its first call's position.
    /// Saved as display metadata; the native messages belong to Rig Memory.
    pub lead_ins: BTreeMap<usize, String>,
    /// Final messages not already committed at earlier steps.
    pub messages: Vec<Arc<Message>>,
    /// Accumulated answer text available for display, including partial output.
    pub text: String,
    /// Monotonic start of the current live interval. Only elapsed time is persisted.
    pub(crate) reasoning_started: Option<Instant>,
    /// Public error code containing no provider secrets; absent on success.
    pub error: Option<String>,
    /// Some(true) means generated, Some(false) means definitely not, and None means unknown.
    pub generated: Option<bool>,
}

impl Outcome {
    /// End a visible reasoning interval exactly once, before output, tool
    /// execution or an interruption. A resumed stream starts a new interval.
    pub(crate) fn finish_reasoning(&mut self, now: Instant) {
        if let Some(start) = self.reasoning_started.take() {
            *self.activity.reasoning_ms.get_or_insert(0) +=
                now.duration_since(start).as_millis() as u64;
        }
    }

    /// Rebuild only the interrupted assistant turn. DeepSeek expects the
    /// original reasoning alongside the prefix when tools are enabled.
    /// Without answer text there is no prefix to continue or steer from.
    pub(crate) fn interrupted_answer(&self) -> Option<AssistantMessage> {
        if self.text.trim().is_empty() {
            return None;
        }
        let mut turn = AssistantMessage::default();
        if !self.activity.reasoning_text.is_empty() {
            turn.content
                .push(AssistantContent::reasoning(&self.activity.reasoning_text));
        }
        turn.content.push(AssistantContent::text(&self.text));
        Some(turn)
    }

    /// Preserve the displayed thinking and prose separately at the first tool
    /// in each batch. Further calls in the batch have no new text to move.
    pub fn begin_tools(&mut self) {
        let thinking = std::mem::take(&mut self.activity.reasoning_text);
        let duration = self.activity.reasoning_ms.take();
        if !thinking.is_empty() {
            if let Some(ms) = duration {
                self.activity
                    .reasoning_before_ms
                    .insert(self.activity.tools.len(), ms);
            }
            self.activity
                .reasoning_before
                .insert(self.activity.tools.len(), thinking);
        }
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

    /// Repeated words in the same block retain the user's actual selection after Unicode text.
    #[test]
    fn quoted_ranges_distinguish_occurrences() {
        use super::{SourceRange, infer_ranges, validate_ranges};
        let answer = "📐 **同一句**，同一句。";
        let first = SourceRange { start: 2, end: 5 };
        let second = SourceRange { start: 6, end: 9 };
        let passage = "同一句".to_owned();
        let check = |ranges: &[SourceRange]| {
            validate_ranges(answer, std::slice::from_ref(&passage), ranges)
        };
        assert!(check(&[second]).is_ok());
        assert!(check(&[first]).is_ok());
        assert!(check(&[SourceRange { start: 1, end: 4 }]).is_err());
        assert!(check(&[SourceRange { start: 6, end: 11 }]).is_err());
        assert!(check(&[]).is_err());
        assert!(validate_ranges(answer, &[passage.clone(), passage], &[second, first]).is_err());
        assert!(infer_ranges(answer, "同一句").is_empty());
        assert_eq!(infer_ranges(answer, "同一句\n\n同一句"), [first, second]);
        assert_eq!(
            infer_ranges(answer, "同一句。"),
            [SourceRange { start: 6, end: 10 }]
        );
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

    /// Only time spent streaming visible reasoning counts, even across a long pause.
    #[test]
    fn reasoning_intervals_exclude_idle_time() {
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut output = super::Outcome {
            reasoning_started: Some(start),
            ..Default::default()
        };
        output.finish_reasoning(start + Duration::from_millis(400));
        output.finish_reasoning(start + Duration::from_secs(10));
        output.reasoning_started = Some(start + Duration::from_secs(15));
        output.finish_reasoning(start + Duration::from_secs(17));
        assert_eq!(output.live_activity()["reasoningMs"], 2400);
    }

    /// Two parallel calls keep one introduction, distinct from the final answer.
    #[test]
    fn tool_batch_keeps_visible_text_once() {
        let mut output = super::Outcome {
            text: "Checking both.".into(),
            ..Default::default()
        };
        output.activity.reasoning_text = "Compare both.".into();
        output.activity.reasoning_ms = Some(1234);
        output.begin_tools();
        output.begin_tools();
        assert!(output.activity.reasoning_ms.is_none());
        assert_eq!(output.live_activity()["reasoningBeforeMs"]["0"], 1234);
        assert!(output.activity.reasoning_text.is_empty());
        assert_eq!(
            output.live_activity()["reasoningBefore"],
            serde_json::json!({"0":"Compare both."})
        );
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
