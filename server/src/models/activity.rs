//! Presentation metadata for one attempt. Only native messages are sent back to the model.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Each tool is correlated by Rig's call ID, including calls finishing out of order.
#[derive(Serialize, Deserialize)]
pub struct ToolActivity {
    /// Position within this run, for display. Providers may reuse an ID in a later turn.
    pub id: String,
    /// Protocol identity used only in memory to match results from the current tool batch.
    #[serde(skip)]
    pub call: Option<rig::message::CallId>,
    /// Registered tool name, never derived from model prose.
    pub name: String,
    /// Delegated task, Bash script or JSON arguments.
    pub input: String,
    /// Display text from the committed result, absent while executing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    /// Process exit status, present only for a completed Bash process.
    #[serde(rename = "exitCode", skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    /// An oversized terminal transcript was stopped at the output limit.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    /// Running, completed, failed or interrupted.
    pub status: String,
}

/// One learner intervention inside an attempt. Several may precede the same tool.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Steer {
    /// Number of tool rows already visible when the learner intervened.
    pub before_tool: usize,
    /// Interrupted answer fragment that precedes this message, possibly empty.
    pub partial: String,
    /// Displayable thinking interrupted by this specific learner message.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub reasoning_text: String,
    /// Active thinking time before the intervention, in milliseconds when measured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_ms: Option<u64>,
    /// Learner's actual message, also recorded as a native user prompt.
    pub text: String,
}

/// Only fields safe for the authenticated reader appear on the live and saved views.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Activity {
    /// A paused attempt holds the thread slot but dispatches no work.
    pub paused: bool,
    /// Learner messages ordered by acceptance within the current attempt.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub steers: Vec<Steer>,
    /// Project notebook resolved for note tools at execution, when recorded.
    pub notebook_id: Option<uuid::Uuid>,
    /// Executed calls, in order of dispatch.
    pub tools: Vec<ToolActivity>,
    /// Web results and provider citations reduced to link, title and preview.
    pub sources: Vec<Value>,
    /// Provider-designated public summaries, never raw reasoning or signatures.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub reasoning_summary: String,
    /// DeepSeek's displayable thinking text for the current answer, separate
    /// from the answer body, provider summaries and native protocol metadata.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub reasoning_text: String,
    /// Cumulative time of completed thinking intervals for this answer, in
    /// milliseconds. Missing on older runs, distinct from a sub-millisecond interval.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_ms: Option<u64>,
    /// Displayed thinking for earlier model turns, keyed by the first tool
    /// position in each batch, like leadIns. Never replay this as a prefix.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub reasoning_before: BTreeMap<usize, String>,
    /// Milliseconds per earlier thought, using the same batch positions as reasoning_before.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub reasoning_before_ms: BTreeMap<usize, u64>,
    /// Reported totals over all model requests in this run.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<Value>,
    /// The last request's input tokens and its model input limit, when both are available.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<Value>,
}
