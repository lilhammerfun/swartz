//! Stage explicit textbook requests in Rig. Only the completed answer transaction
//! enqueues the work. The separate author owns the manuscript and produces a preview.
use crate::models::textbook::RevisionRequest;
use rig::tool::{ContextValue, Tool, ToolContext, ToolExecutionError};
use serde_json::{Value, json};

/// The tool owns no database handle and cannot mutate a manuscript or approve an edit.
pub(super) struct RequestTextbookRevision;

impl ContextValue for RevisionRequest {
    const KEY: &'static str = "swartz.textbook_revision";
}

impl Tool for RequestTextbookRevision {
    const NAME: &'static str = "request_textbook_revision";
    type Args = RevisionRequest;
    type Output = Value;
    type Error = ToolExecutionError;

    /// State the consent boundary and what the background author can actually see.
    fn description(&self) -> String {
        "Only when the learner explicitly asks to revise their existing textbook, send a self-contained request for a draft. Resolve references such as 'that example' using the conversation. The author will not receive chat history. Omit unrelated details, personal information, tool logs and dialogue. Changes are submitted with the final answer and require the learner to review and accept the draft.".into()
    }

    /// A correction may need no new subject material. Location and desired change are essential.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["target","change"],"properties":{
            "target":{"type":"string","description":"Chapter, passage, topic or scope, in the learner's language."},
            "change":{"type":"string","description":"What to correct or improve and what must stay intact."},
            "material":{"type":"string","description":"Relevant facts, exact examples, code or sources needed by the author. Omit when unnecessary."}
        }})
    }

    /// Hand the typed request to the current run without claiming the book was changed.
    async fn call(
        &self,
        ctx: &mut ToolContext,
        args: RevisionRequest,
    ) -> Result<Value, Self::Error> {
        if args.target.trim().is_empty() || args.change.trim().is_empty() {
            return Err(ToolExecutionError::invalid_args(
                "Specify the target and the requested change.",
            ));
        }
        ctx.insert_result(args)
            .map_err(|e| ToolExecutionError::other(e.to_string()))?;
        Ok(
            json!({"status":"pending_answer","next":"The author will prepare a preview after this answer. No revision has been applied."}),
        )
    }
}
