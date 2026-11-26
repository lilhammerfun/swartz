//! A requested textbook change, not another Agent execution engine.

use serde::{Deserialize, Serialize};

use super::{ChapterId, SectionId, TextbookBase, TextbookId, todos::KnowledgeUnitId};
use crate::models::{
    conversations::sessions::MessageSpan,
    operations::{Revision, Timestamp},
    projects::project::ProjectId,
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct SynthesisId(pub String);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum SynthesisDestination {
    NewChapter { title: String },
    AppendSections { chapter_id: ChapterId },
    ReviseSections { section_ids: Vec<SectionId> },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SynthesisSnapshot {
    pub id: SynthesisId,
    pub project_id: ProjectId,
    pub base: TextbookBase,
    pub sources: Vec<MessageSpan>,
    pub instructions: String,
    pub destination: SynthesisDestination,
    pub revision: Revision,
    pub state: SynthesisState,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum SynthesisState {
    Queued,
    Running {
        native_execution: String,
    },
    Committed {
        textbook_id: TextbookId,
        revision: Revision,
        at: Timestamp,
    },
    Failed {
        code: SynthesisFailure,
    },
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SynthesisFailure {
    GenerationFailed,
    SourceUnavailable,
    TextbookChanged,
    ProjectDeleted,
    OutcomeUnknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GeneratedSection {
    pub title: String,
    pub markdown: String,
    pub sources: Vec<MessageSpan>,
    pub plan_items: Vec<crate::models::projects::learning::PlanItemId>,
    pub covered_knowledge: Vec<KnowledgeUnitId>,
}
