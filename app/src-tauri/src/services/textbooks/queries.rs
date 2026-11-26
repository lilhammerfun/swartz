use serde::{Deserialize, Serialize};

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::MessageSpan,
        operations::Revision,
        projects::project::ProjectId,
        textbooks::{SectionId, TextbookId, TextbookSnapshot},
    },
    services::{access::ReadAccess, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReadTextbook {
    pub textbook_id: TextbookId,
    pub revision: Option<Revision>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SectionSources {
    pub textbook_id: TextbookId,
    pub section_id: SectionId,
    pub revision: Revision,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResolvedSource {
    pub source: MessageSpan,
    pub original_text: String,
}

pub(crate) async fn project_textbook(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _project_id: ProjectId,
) -> Result<Option<TextbookSnapshot>, OperationError> {
    todo!("Return None until first publication; project and textbook IDs are independent")
}

pub(crate) async fn read_textbook(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _input: ReadTextbook,
) -> Result<TextbookSnapshot, OperationError> {
    todo!(
        "Read the requested retained version; REVIEW A/D: deleted project and historical version access"
    )
}

pub(crate) async fn textbook_section_sources(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _input: SectionSources,
) -> Result<Vec<MessageSpan>, OperationError> {
    todo!(
        "Keep citations attached to their textbook version regardless of current conversation placement"
    )
}

pub(crate) async fn resolve_message_source(
    _harness: &HarnessService,
    _access: &ReadAccess,
    _source: MessageSpan,
) -> Result<ResolvedSource, OperationError> {
    todo!(
        "REVIEW B: resolve durable native message/part identity and validate digest/range; distinguish unavailable from changed"
    )
}
