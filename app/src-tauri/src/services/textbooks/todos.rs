use serde::{Deserialize, Serialize};

use crate::{
    models::{
        operations::{OperationId, Page, PageRequest, Revision, WriteReceipt},
        projects::project::ProjectId,
        textbooks::{
            synthesis::{SynthesisDestination, SynthesisSnapshot},
            todos::{SynthesisTodo, SynthesisTodoId},
        },
    },
    services::{
        access::{LearnerAction, ReadAccess},
        error::OperationError,
    },
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TodoFilter {
    Pending,
    Organizing,
    Done,
    Ignored,
    Closed,
    All,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ListSynthesisTodos {
    pub project_id: Option<ProjectId>,
    pub state: TodoFilter,
    pub unread_only: bool,
    pub page: PageRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TodoAction {
    pub operation_id: OperationId,
    pub todo_id: SynthesisTodoId,
    pub expected_revision: Revision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AcceptSynthesisTodo {
    pub action: TodoAction,
    pub destination: SynthesisDestination,
}

pub(crate) async fn list_synthesis_todos(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _input: ListSynthesisTodos,
) -> Result<Page<SynthesisTodo>, OperationError> {
    todo!(
        "Read standalone notifications with concrete knowledge/source/target; unread is independent of pending"
    )
}

pub(crate) async fn read_synthesis_todo(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _todo_id: SynthesisTodoId,
) -> Result<SynthesisTodo, OperationError> {
    todo!("Read without implicitly marking seen, ignored or done")
}

pub(crate) async fn mark_synthesis_todo_seen(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: TodoAction,
) -> Result<WriteReceipt<SynthesisTodo>, OperationError> {
    todo!("Set seen_at idempotently; leave pending business state intact")
}

pub(crate) async fn accept_synthesis_todo(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: AcceptSynthesisTodo,
) -> Result<WriteReceipt<SynthesisSnapshot>, OperationError> {
    todo!(
        "Atomically queue one synthesis and mark Organizing; concurrent accepts return that same active synthesis; REVIEW A/D: moved source or deleted target"
    )
}

pub(crate) async fn ignore_synthesis_todo(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: TodoAction,
) -> Result<WriteReceipt<SynthesisTodo>, OperationError> {
    todo!(
        "Persist explicit rejection and knowledge suppression; do not interpret unread or cancellation as ignored; reject an active publication race"
    )
}
