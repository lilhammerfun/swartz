//! Give the tutor current textbook task information and stage explicit edits in Rig.
//! Only the completed answer transaction enqueues work for the separate author.
use crate::models::textbook::RevisionRequest;
use rig::tool::{ContextValue, Tool, ToolContext, ToolExecutionError};
use serde_json::{Value, json};

/// An outline approval can interrupt a combined edit. The author needs the approved
/// headings and a separate prose brief when the tutor resumes that same request.
pub(super) const REVISION_INSTRUCTIONS: &str = r#"
When the learner explicitly asks to edit existing textbook prose, call request_textbook_revision
for this request. Earlier requests and other background jobs do not cover new instructions.
For a combined heading and prose change, first use ask_user for the outline. After it is saved,
call request_textbook_revision with the approved headings and requested body changes before
answering. Saving titles or plan descriptions does not rewrite the section text or submit it
to the author. Respect a declined or deferred change. Do not request prose for a title-only edit.
Resolve references like 'that example' into a self-contained target, change and necessary material
in the learner's language. Send only what the author needs, never chat history. Clarify ambiguous
edits. Do not submit ordinary questions, criticism or hypothetical edits. A successful request
is staged until this answer completes. Direct the learner to Textbook to review any proposal.
A revision request alone is not a lesson and needs no record_learning call."#;

/// Project the workspace status without job IDs, timestamps or user-authored titles.
/// This snapshot belongs to the live agent, never to the durable conversation history.
pub(super) fn task_context(status: &Value) -> String {
    let jobs = status["jobs"].as_array().map(|jobs| {
        jobs.iter()
            .map(|job| json!({"source":job["source"],"status":job["status"]}))
            .collect::<Vec<_>>()
    });
    let snapshot = json!({"edition":status["edition"],"jobs":jobs});
    format!(
        "Use this current textbook snapshot over earlier messages and tool receipts.\n{snapshot}\n\
         An empty jobs list means no outstanding tasks. It cannot confirm a particular edit. \
         Only queued means waiting to run. A writing job is running, proposed awaits review, \
         deferred is postponed and failed has stopped. Job metadata alone cannot identify \
         which edits a task covers."
    )
}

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
