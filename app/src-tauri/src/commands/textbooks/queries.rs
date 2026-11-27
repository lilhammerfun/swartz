use crate::{
    agents::AgentHost,
    commands::error::CommandError,
    models::{
        conversations::sessions::MessageSpan, projects::project::ProjectId,
        textbooks::TextbookSnapshot,
    },
    services::{
        access::ReadAccess,
        textbooks::queries::{self, ReadTextbook, ResolvedSource, SectionSources},
    },
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn project_textbook(
    store: tauri::State<'_, BusinessStore>,
    project_id: ProjectId,
) -> Result<Option<TextbookSnapshot>, CommandError> {
    queries::project_textbook(store.inner(), &ReadAccess::Learner, project_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn read_textbook(
    store: tauri::State<'_, BusinessStore>,
    input: ReadTextbook,
) -> Result<TextbookSnapshot, CommandError> {
    queries::read_textbook(store.inner(), &ReadAccess::Learner, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn textbook_section_sources(
    store: tauri::State<'_, BusinessStore>,
    input: SectionSources,
) -> Result<Vec<MessageSpan>, CommandError> {
    queries::textbook_section_sources(store.inner(), &ReadAccess::Learner, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn resolve_message_source(
    agent_host: tauri::State<'_, AgentHost>,
    source: MessageSpan,
) -> Result<ResolvedSource, CommandError> {
    queries::resolve_message_source(agent_host.inner(), &ReadAccess::Learner, source)
        .await
        .map_err(Into::into)
}
