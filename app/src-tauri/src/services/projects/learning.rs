use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::MessageSpan,
        operations::{OperationId, Page, PageRequest, Revision, WriteReceipt},
        projects::{
            learning::{LearningState, MasteryAssessment, MasteryJudgment, PlanItemId},
            project::ProjectId,
        },
    },
    services::{
        access::{LearnerAction, ReadAccess, TutorContext},
        error::OperationError,
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReviseLearning {
    pub operation_id: OperationId,
    pub project_id: ProjectId,
    pub expected_revision: Revision,
    pub goal: GoalChange,
    pub plan: PlanChange,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum GoalChange {
    Keep {},
    Set { content: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum PlanChange {
    Keep {},
    Create {
        overview: String,
        items: Vec<NewPlanItem>,
    },
    Revise {
        edits: Vec<PlanEdit>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct NewPlanItem {
    pub title: String,
    pub learning_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum PlanEdit {
    AddItem {
        item: NewPlanItem,
        before: Option<PlanItemId>,
    },
    RenameItem {
        item_id: PlanItemId,
        title: String,
    },
    ReorderItem {
        item_id: PlanItemId,
        before: Option<PlanItemId>,
    },
    ReplaceItem {
        item_id: PlanItemId,
        replacement: NewPlanItem,
    },
    RemoveItem {
        item_id: PlanItemId,
    },
    SetOverview {
        overview: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PlanItemAction {
    pub operation_id: OperationId,
    pub project_id: ProjectId,
    pub item_id: PlanItemId,
    pub expected_revision: Revision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RecordMasteryAssessment {
    pub operation_id: OperationId,
    pub project_id: ProjectId,
    pub item_id: PlanItemId,
    pub expected_learning_revision: Revision,
    pub judgment: MasteryJudgment,
    pub reason: String,
    pub evidence: Vec<MessageSpan>,
}

pub(crate) async fn read_learning_state(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _project_id: ProjectId,
) -> Result<LearningState, OperationError> {
    todo!("Read optional goal/plan, focus, independent mastery and learner disposition")
}

/// Goal and plan changes in this request commit together. Goal-only changes preserve plan/progress.
pub(crate) async fn revise_learning(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: ReviseLearning,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    todo!(
        "Preserve item identity for rename/reorder; replace learning content with a NEW unassessed item; REVIEW D: hierarchy and removal/history policy"
    )
}

pub(crate) async fn select_plan_item(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    todo!("Change focus without modifying mastery or skip decisions")
}

pub(crate) async fn skip_plan_item(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    todo!("Record learner choice only; skipping is never evidence of mastery")
}

pub(crate) async fn include_plan_item(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    todo!("Undo skip while preserving Tutor assessments")
}

/// Tutor-only; there is deliberately no corresponding learner IPC setter.
pub(crate) async fn record_mastery_assessment(
    _store: &BusinessStore,
    _tutor: &TutorContext,
    _input: RecordMasteryAssessment,
) -> Result<WriteReceipt<MasteryAssessment>, OperationError> {
    todo!(
        "Validate current item, placement revision and durable message evidence; append assessment; REVIEW D: reassessment of mastered items"
    )
}

pub(crate) async fn list_mastery_assessments(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _project_id: ProjectId,
    _item_id: PlanItemId,
    _page: PageRequest,
) -> Result<Page<MasteryAssessment>, OperationError> {
    todo!("Read evidence history including retired/replaced item identities")
}
