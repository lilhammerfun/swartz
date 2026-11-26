//! Both creation intents use the same application operation.
#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use crate::{
    commands::{access::learner_action, error::CommandError},
    models::operations::WriteReceipt,
    services::projects::create::{self, CreateProject, CreatedProject},
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn create_project(
    store: tauri::State<'_, BusinessStore>,
    input: CreateProject,
) -> Result<WriteReceipt<CreatedProject>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    create::create_project(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
