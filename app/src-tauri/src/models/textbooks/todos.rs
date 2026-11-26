//! Independent system notifications; seen, ignored, and organized are different facts.

use serde::{Deserialize, Serialize};

use super::synthesis::SynthesisId;
use crate::models::{
    conversations::sessions::MessageSpan,
    operations::{Revision, Timestamp},
    projects::project::ProjectId,
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct SynthesisTodoId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct KnowledgeUnitId(pub String);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SynthesisTodo {
    pub id: SynthesisTodoId,
    pub knowledge_id: KnowledgeUnitId,
    pub project_id: ProjectId,
    pub suggested_title: String,
    pub explanation: String,
    pub sources: Vec<MessageSpan>,
    pub created_at: Timestamp,
    pub seen_at: Option<Timestamp>,
    pub revision: Revision,
    pub state: SynthesisTodoState,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum SynthesisTodoState {
    Pending { last_failure: Option<String> },
    Organizing { synthesis_id: SynthesisId },
    Done { synthesis_id: SynthesisId },
    Ignored { at: Timestamp },
    // REVIEW: project deletion closes a todo without recording learner rejection.
    Closed { reason: TodoCloseReason },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TodoCloseReason {
    ProjectDeleted,
}
