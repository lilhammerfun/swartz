//! Coordinate the tutor's revision proposals and controls for existing writing tasks.
//! The shared question flow owns decisions and submits approved briefs.
use rig::tool::{Tool, ToolContext, ToolExecutionError};
use serde_json::{Value, json};

/// Distinguish a defect in a particular explanation from ordinary tutoring.
pub(super) const REVISION_INSTRUCTIONS: &str = r#"
Choose by scope. "Rewrite this paragraph" and "rewrite chapter three" are
targeted revisions. Use draft.revisions even for a complete replacement of
a local explanation. Reserve writeTextbook.rewrite for the entire book.
Read the outline with read_sections([]). Copy key and numbered target together.
Each item covers only that heading's own body. For a whole chapter include
its child headings explicitly. Combine instructions for the same location.
For a passage, read that heading and copy only the exact original Markdown
into passage. Supply occurrence (starting at 1) for repeated text. Use separate
items for disjoint passages. Do not widen a local request if the source cannot
be located. Clarify ambiguous scope and seek separate consent for extra work.
If invalid_revision_scope is returned, check the numbering, keys and source
text, then correct the proposal without enlarging the requested scope.
Use the quote, current section or named topic and read_sections to understand
the difficulty. A reading obstacle alone does not establish an editing request.
If the learner wants a change but the target or remedy remains uncertain,
discuss it in a normal reply. Once the desired correction and scope are clear,
proactively propose the fix even if they did not use an editing command. Ordinary subject questions, requests for assessment,
hypotheticals and requests for explanation only do not call for an edit.
Use ask_user once with question explaining the obstacle and why the fix helps, and
draft.revisions listing all proposed changes. Use the learner's language. Specify each
target and concrete change, what to preserve, and the material or teaching design needed to teach it.
When a worked explanation resolved a difficulty, pass on its concrete inputs, the
intermediate reasoning that made it click and the decisive comparison or diagram
reading path. Preserve that explanation in subject terms, without quoting the chat
or reducing it to an instruction like "add an example". Resolve references like "that example". The author sees this brief, not chat.
Never include private details. A targeted draft.revisions brief must use saved
headings and needs its own approval. Only offer course-wide writing alongside
a new goal or plan when the learner has not limited the work to specific places.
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
    command: crate::models::drafting::Command,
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
