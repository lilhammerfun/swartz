//! Learning content identity, Tutor assessment, and learner choices are separate facts.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

use serde::{Deserialize, Serialize};

use crate::models::{
    conversations::sessions::MessageSpan,
    operations::{Revision, Timestamp},
    projects::project::ProjectId,
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct PlanItemId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct AssessmentId(pub String);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LearningState {
    pub project_id: ProjectId,
    pub revision: Revision,
    pub goal: Option<LearningGoal>,
    pub plan: Option<LearningPlan>,
    pub focus: Option<PlanItemId>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LearningGoal {
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LearningPlan {
    pub overview: String,
    // REVIEW: ordered items for V1; hierarchy is not inferred from the old mind-map DTO.
    pub items: Vec<PlanItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanItem {
    pub id: PlanItemId,
    pub title: String,
    /// Changing learning content requires ReplaceItem and a new identity.
    pub learning_content: String,
    pub mastery: Mastery,
    pub disposition: LearningDisposition,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Mastery {
    Unassessed,
    NeedsPractice { assessment_id: AssessmentId },
    Mastered { assessment_id: AssessmentId },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MasteryJudgment {
    NeedsPractice,
    Mastered,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LearningDisposition {
    Included,
    Skipped,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MasteryAssessment {
    pub id: AssessmentId,
    pub project_id: ProjectId,
    pub item_id: PlanItemId,
    pub judgment: MasteryJudgment,
    pub reason: String,
    pub evidence: Vec<MessageSpan>,
    pub assessed_at: Timestamp,
}
