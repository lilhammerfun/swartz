use serde::{Deserialize, Serialize};

use crate::{
    models::{
        operations::{Page, PageRequest},
        projects::{
            learning::LearningState,
            project::{ProjectId, ProjectSummary},
        },
        textbooks::TextbookId,
    },
    services::{access::ReadAccess, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ListProjects {
    pub search: Option<String>,
    pub page: PageRequest,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectDetails {
    pub summary: ProjectSummary,
    pub learning: LearningState,
    pub textbook_id: Option<TextbookId>,
}

pub(crate) async fn list_projects(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _input: ListProjects,
) -> Result<Page<ProjectSummary>, OperationError> {
    todo!(
        "Read visible active projects with stable pagination; zero conversations and missing learning state are legal"
    )
}

pub(crate) async fn project_details(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _project_id: ProjectId,
) -> Result<ProjectDetails, OperationError> {
    todo!("Read current business state; do not reinterpret legacy DTO defaults as the new contract")
}

pub(crate) async fn archived_project_snapshot(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _project_id: ProjectId,
) -> Result<ProjectDetails, OperationError> {
    todo!("REVIEW A: deleted project read-only retention; do not implicitly restore it")
}
