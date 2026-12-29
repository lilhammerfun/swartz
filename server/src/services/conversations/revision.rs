//! Stage explicit textbook edits in Rig until the answer succeeds.
//! Only the completed answer transaction enqueues work for the separate author.
use crate::models::{learning::InstructionalDesign, textbook::RevisionRequest};
use rig::tool::{ContextValue, Tool, ToolContext, ToolExecutionError};
use schemars::JsonSchema;
use serde_json::{Value, json};

/// An outline approval can interrupt a combined edit. The author needs the approved
/// headings and a separate prose brief when the tutor resumes that same request.
pub(super) const REVISION_INSTRUCTIONS: &str = r#"
When the learner explicitly asks to edit existing textbook prose, call request_textbook_revision
for this request. Earlier requests and other background jobs do not cover new instructions.
For a combined heading and prose change, first use ask_user for the outline. After it is saved,
call request_textbook_revision with the approved headings and requested body changes before
answering. Saving titles or plan descriptions does not rewrite the section text or submit it
to the author. Respect a declined or deferred change. For a book rename use ask_user with draft.bookTitle. Do not request prose for a title-only edit.
Write a standalone editorial brief in the learner's language. Resolve references like 'that
example'. Convert a complaint into the intended change to the book. Keep the target and
binding constraints exact. An assistant's suggestion is optional material unless the learner
adopted it. Preserve wording verbatim only when requested. For a conceptual rewrite include
the relevant teaching design, including the reader's stated starting point and the
distinction a demonstration should reveal. The author cannot see personal background.
Omit the conversation, reactions, apologies, prior attempts and promises. Clarify ambiguous
edits. Do not submit ordinary questions, criticism or hypothetical edits. A successful request
is staged until this answer completes. The project setting controls whether publication requires review. Check pending work in Background tasks.
For an edit alone, acknowledge the handoff briefly. Leave the full prose to the author.
Only draft text in chat as well if explicitly requested. An edit alone needs no
record_learning call."#;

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

    /// The independent author gets the scope and source material with no chat transcript.
    fn description(&self) -> String {
        "Only when the learner explicitly asks to revise their existing textbook, send a self-contained request for a draft. Resolve references such as 'that example' using the conversation. The author will not receive chat history. Omit unrelated details, personal information, tool logs and dialogue. Changes are submitted with the final answer and follow the project’s publication setting.".into()
    }

    /// A correction may need no new subject material. Location and desired change are essential.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["target","change"],"properties":{
            "target":{"type":"string","description":"Chapter, passage, topic or scope, in the learner's language."},
            "change":{"type":"string","description":"Desired state of the passage and constraints on what to preserve. No commentary on the exchange."},
            "material":{"type":"string","description":"Subject facts, exact examples, assumptions, sources or specifically requested literal text. Separate examples from requirements."},
            "design":InstructionalDesign::json_schema(&mut Default::default())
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
            json!({"status":"pending_answer","next":"The author will process the request after this answer. No revision has been applied."}),
        )
    }
}

/// Authorized project context for an explicit change to an existing writing job.
/// Initial writing permission is handled by the ordinary learning decision.
pub(super) struct ControlTextbook {
    /// Live workflow and storage clients.
    pub state: crate::AppState,
    /// Session owner, never chosen by the model.
    pub user: uuid::Uuid,
    /// Project resolved from the active conversation.
    pub project: uuid::Uuid,
}

/// A command targets the job returned by list_jobs, not a mutable current job.
#[derive(serde::Deserialize)]
pub(super) struct Operation {
    /// Project-local job, checked again by the shared control service.
    job: uuid::Uuid,
    /// Use the same signal schema as direct controls, including the retry attempt.
    #[serde(flatten)]
    command: crate::workers::drafts::Command,
}

impl Tool for ControlTextbook {
    const NAME: &'static str = "control_textbook";
    type Args = Operation;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Keep inspection distinct from controlling paid work.
    fn description(&self) -> String {
        "Only on the learner's explicit instruction, control a running textbook_draft identified with list_jobs. Pause or resume, cancel retaining saved sections, retry one specific failure, or prioritize an approved chapter. Never retry automatically. A signal is a request, not proof of completion.".into()
    }

    /// Chapter IDs come from the approved plan. Never accept a user or project ID.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["job","action"],"properties":{
            "job":{"type":"string","description":"Running textbook_draft job ID from list_jobs."},
            "action":{"type":"string","enum":["pause","resume","cancel","retry","prioritize"]},
            "failure":{"type":"integer","description":"Only for retry, copy the current progress.failure."},
            "chapter":{"type":"string","description":"Only for prioritize, supply the top-level plan node ID."}
        }})
    }

    /// The existing service owns authentication, withdrawal and signal delivery.
    async fn call(&self, _: &mut ToolContext, args: Operation) -> Result<Value, Self::Error> {
        crate::services::drafting::control(
            &self.state,
            self.user,
            self.project,
            args.job,
            args.command,
        )
        .await
        .map_err(|e| {
            ToolExecutionError::other(
                "Could not deliver the command. Check list_jobs before responding.",
            )
            .with_source(e)
        })?;
        Ok(json!({"status":"requested","job":args.job,"command":args.command}))
    }
}
