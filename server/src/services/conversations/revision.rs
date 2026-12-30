//! Coordinate the tutor's revision proposals and controls for existing writing tasks.
//! The shared question flow owns decisions and submits approved briefs.
use rig::tool::{Tool, ToolContext, ToolExecutionError};
use serde_json::{Value, json};

/// Distinguish a defect in a particular explanation from ordinary tutoring.
pub(super) const REVISION_INSTRUCTIONS: &str = r#"
When the learner identifies a concrete obstacle in the book (an abrupt transition,
an unexplained premise, a confusing example, an error or missing reasoning), explain
the missing step briefly and propose a targeted fix now, even without an imperative
to edit. Do the same for a direct prose edit request. Use the quote, current section,
or named topic and read_sections as needed. If the target or problem is unclear, ask
one focused clarification first. Ordinary subject questions, requests for assessment,
hypotheticals and requests for explanation only do not call for an edit.
Use ask_user once with question explaining the obstacle and why the fix helps, and
draft.revisions listing all proposed changes. Use the learner's language. Specify each
target and concrete change, what to preserve, and the material or teaching design needed to teach it.
When a worked explanation resolved a difficulty, pass on its concrete inputs, the
intermediate reasoning that made it click and the decisive comparison or diagram
reading path. Preserve that explanation in subject terms, without quoting the chat
or reducing it to an instruction like "add an example". Resolve references like "that example". The author sees this brief, not chat.
Never include private details. A targeted draft.revisions brief must use saved
headings and needs its own approval. A change of course with a writing proposal
uses draft.writeTextbook together with the new goal or plan instead.
Use draft.bookTitle alone for a rename. Do not substitute record_learning, automatic
editing or whole-book writing for this approval. Respect refusal or deferral.
Only revisionQueued=true confirms submission. Acknowledge it briefly. Publication
follows project review settings. Do not claim the text has already changed."#;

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
