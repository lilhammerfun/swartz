#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use crate::{
    commands::{access::learner_action, error::CommandError},
    models::{
        operations::{Page, PageRequest, WriteReceipt},
        projects::{
            learning::{LearningState, MasteryAssessment, PlanItemId},
            project::ProjectId,
        },
    },
    services::{
        access::ReadAccess,
        projects::learning::{self, PlanItemAction, ReviseLearning},
    },
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn read_learning_state(
    store: tauri::State<'_, BusinessStore>,
    project_id: ProjectId,
) -> Result<LearningState, CommandError> {
    learning::read_learning_state(store.inner(), &ReadAccess::Learner, project_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn revise_learning(
    store: tauri::State<'_, BusinessStore>,
    input: ReviseLearning,
) -> Result<WriteReceipt<LearningState>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    learning::revise_learning(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn select_plan_item(
    store: tauri::State<'_, BusinessStore>,
    input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    learning::select_plan_item(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn skip_plan_item(
    store: tauri::State<'_, BusinessStore>,
    input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    learning::skip_plan_item(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn include_plan_item(
    store: tauri::State<'_, BusinessStore>,
    input: PlanItemAction,
) -> Result<WriteReceipt<LearningState>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    learning::include_plan_item(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn list_mastery_assessments(
    store: tauri::State<'_, BusinessStore>,
    project_id: ProjectId,
    item_id: PlanItemId,
    page: PageRequest,
) -> Result<Page<MasteryAssessment>, CommandError> {
    learning::list_mastery_assessments(
        store.inner(),
        &ReadAccess::Learner,
        project_id,
        item_id,
        page,
    )
    .await
    .map_err(Into::into)
}

// Intentionally no record_mastery_assessment command: assessment belongs to the Tutor.
