use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::MessageSpan,
        operations::{Revision, WriteReceipt},
        projects::learning::{LearningState, MasteryAssessment, MasteryJudgment, PlanItemId},
    },
    services::{
        access::TutorContext,
        error::OperationError,
        projects::learning::{
            self, GoalChange, PlanChange, PlanItemAction, RecordMasteryAssessment, ReviseLearning,
        },
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReviseLearningArgs {
    pub expected_revision: Revision,
    pub goal: GoalChange,
    pub plan: PlanChange,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PlanItemArgs {
    pub item_id: PlanItemId,
    pub expected_revision: Revision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AssessMasteryArgs {
    pub item_id: PlanItemId,
    pub expected_learning_revision: Revision,
    pub judgment: MasteryJudgment,
    pub reason: String,
    pub evidence: Vec<MessageSpan>,
}

fn item_action(
    context: &TutorContext,
    args: PlanItemArgs,
) -> Result<PlanItemAction, OperationError> {
    Ok(PlanItemAction {
        operation_id: context.operation_id.clone(),
        project_id: context
            .project_id
            .clone()
            .ok_or(OperationError::ActionNotAuthorized)?,
        item_id: args.item_id,
        expected_revision: args.expected_revision,
    })
}

pub(crate) async fn revise_learning(
    store: &BusinessStore,
    context: &TutorContext,
    args: ReviseLearningArgs,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    learning::revise_learning(
        store,
        authority,
        ReviseLearning {
            operation_id: context.operation_id.clone(),
            project_id: context
                .project_id
                .clone()
                .ok_or(OperationError::ActionNotAuthorized)?,
            expected_revision: args.expected_revision,
            goal: args.goal,
            plan: args.plan,
        },
    )
    .await
}

pub(crate) async fn select_plan_item(
    store: &BusinessStore,
    context: &TutorContext,
    args: PlanItemArgs,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    learning::select_plan_item(store, authority, item_action(context, args)?).await
}

pub(crate) async fn skip_plan_item(
    store: &BusinessStore,
    context: &TutorContext,
    args: PlanItemArgs,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    learning::skip_plan_item(store, authority, item_action(context, args)?).await
}

pub(crate) async fn include_plan_item(
    store: &BusinessStore,
    context: &TutorContext,
    args: PlanItemArgs,
) -> Result<WriteReceipt<LearningState>, OperationError> {
    let authority = context
        .learner_action
        .as_ref()
        .ok_or(OperationError::AuthorizationRequired)?;
    learning::include_plan_item(store, authority, item_action(context, args)?).await
}

pub(crate) async fn record_mastery_assessment(
    store: &BusinessStore,
    context: &TutorContext,
    args: AssessMasteryArgs,
) -> Result<WriteReceipt<MasteryAssessment>, OperationError> {
    learning::record_mastery_assessment(
        store,
        context,
        RecordMasteryAssessment {
            operation_id: context.operation_id.clone(),
            project_id: context
                .project_id
                .clone()
                .ok_or(OperationError::ActionNotAuthorized)?,
            item_id: args.item_id,
            expected_learning_revision: args.expected_learning_revision,
            judgment: args.judgment,
            reason: args.reason,
            evidence: args.evidence,
        },
    )
    .await
}
