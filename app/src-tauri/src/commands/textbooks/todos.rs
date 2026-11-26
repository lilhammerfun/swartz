use crate::{
    commands::{access::learner_action, error::CommandError},
    models::{
        operations::{Page, WriteReceipt},
        textbooks::{
            synthesis::SynthesisSnapshot,
            todos::{SynthesisTodo, SynthesisTodoId},
        },
    },
    services::{
        access::ReadAccess,
        textbooks::todos::{self, AcceptSynthesisTodo, ListSynthesisTodos, TodoAction},
    },
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn list_synthesis_todos(
    store: tauri::State<'_, BusinessStore>,
    input: ListSynthesisTodos,
) -> Result<Page<SynthesisTodo>, CommandError> {
    todos::list_synthesis_todos(store.inner(), &ReadAccess::Learner, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn read_synthesis_todo(
    store: tauri::State<'_, BusinessStore>,
    todo_id: SynthesisTodoId,
) -> Result<SynthesisTodo, CommandError> {
    todos::read_synthesis_todo(store.inner(), &ReadAccess::Learner, todo_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn mark_synthesis_todo_seen(
    store: tauri::State<'_, BusinessStore>,
    input: TodoAction,
) -> Result<WriteReceipt<SynthesisTodo>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    todos::mark_synthesis_todo_seen(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn accept_synthesis_todo(
    store: tauri::State<'_, BusinessStore>,
    input: AcceptSynthesisTodo,
) -> Result<WriteReceipt<SynthesisSnapshot>, CommandError> {
    let authority = learner_action(&input.action.operation_id, &input)?;
    todos::accept_synthesis_todo(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn ignore_synthesis_todo(
    store: tauri::State<'_, BusinessStore>,
    input: TodoAction,
) -> Result<WriteReceipt<SynthesisTodo>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    todos::ignore_synthesis_todo(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
