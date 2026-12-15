//! Presentation metadata for one attempt. Only native messages are sent back to the model.
use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// Only fields safe for the authenticated reader appear on the live and saved views.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Activity {
    /// Notebook resolved for note tools at execution, or the ungrouped notebook when absent.
    pub notebook_id: Option<uuid::Uuid>,
    /// Executed calls, in order of dispatch.
    pub tools: Vec<ToolActivity>,
    /// Web results and provider citations reduced to link, title and preview.
    pub sources: Vec<Value>,
    /// Provider-designated public summaries, never raw reasoning or signatures.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub reasoning_summary: String,
    /// Reported totals over all model requests in this run.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<Value>,
    /// The last request's input tokens and its model input limit, when both are available.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<Value>,
}
