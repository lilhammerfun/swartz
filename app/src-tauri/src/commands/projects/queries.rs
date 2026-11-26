#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use crate::{
    commands::error::CommandError,
    models::{
        operations::Page,
        projects::project::{ProjectId, ProjectSummary},
    },
    services::{
        access::ReadAccess,
        projects::queries::{self, ListProjects, ProjectDetails},
    },
    storage::business::BusinessStore,
};

// Replaces the existing registered list_projects adapter when the new store is connected.
// Two #[tauri::command] items with that name export colliding macros even in different modules.
pub(crate) async fn list_projects(
    store: tauri::State<'_, BusinessStore>,
    input: ListProjects,
) -> Result<Page<ProjectSummary>, CommandError> {
    queries::list_projects(store.inner(), &ReadAccess::Learner, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn project_details(
    store: tauri::State<'_, BusinessStore>,
    project_id: ProjectId,
) -> Result<ProjectDetails, CommandError> {
    queries::project_details(store.inner(), &ReadAccess::Learner, project_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn archived_project_snapshot(
    store: tauri::State<'_, BusinessStore>,
    project_id: ProjectId,
) -> Result<ProjectDetails, CommandError> {
    queries::archived_project_snapshot(store.inner(), &ReadAccess::Learner, project_id)
        .await
        .map_err(Into::into)
}
