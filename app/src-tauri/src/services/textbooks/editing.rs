use serde::{Deserialize, Serialize};

use crate::{
    models::{
        conversations::sessions::MessageSpan,
        operations::{OperationId, Revision, WriteReceipt},
        textbooks::{ChapterId, SectionId, TextbookId, TextbookSnapshot},
    },
    services::{access::LearnerAction, error::OperationError},
    storage::business::BusinessStore,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct EditTextbook {
    pub operation_id: OperationId,
    pub textbook_id: TextbookId,
    pub expected_revision: Revision,
    pub edits: Vec<TextbookEdit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum TextbookEdit {
    RenameBook {
        title: String,
    },
    RenameChapter {
        chapter_id: ChapterId,
        title: String,
    },
    RenameSection {
        section_id: SectionId,
        title: String,
    },
    ReorderChapter {
        chapter_id: ChapterId,
        before: Option<ChapterId>,
    },
    MoveSection {
        section_id: SectionId,
        chapter_id: ChapterId,
        before: Option<SectionId>,
    },
    ReviseSection {
        section_id: SectionId,
        markdown: String,
        sources: Vec<MessageSpan>,
    },
}

pub(crate) async fn edit_textbook(
    _store: &BusinessStore,
    _authority: &LearnerAction,
    _input: EditTextbook,
) -> Result<WriteReceipt<TextbookSnapshot>, OperationError> {
    todo!(
        "REVIEW D: manual editing scope/authorship; preserve provenance for rename/reorder and validate explicit source changes"
    )
}
