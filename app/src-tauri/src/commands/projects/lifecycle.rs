#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use crate::{
    commands::{access::learner_action, error::CommandError},
    models::{operations::WriteReceipt, projects::project::ProjectSnapshot},
    services::projects::lifecycle::{self, DeleteProject, DeletedProject, RenameProject},
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn rename_project(
    store: tauri::State<'_, BusinessStore>,
    input: RenameProject,
) -> Result<WriteReceipt<ProjectSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    lifecycle::rename_project(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn delete_project(
    store: tauri::State<'_, BusinessStore>,
    input: DeleteProject,
) -> Result<WriteReceipt<DeletedProject>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    lifecycle::delete_project(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
