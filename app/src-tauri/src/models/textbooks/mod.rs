//! Textbooks and source citations; neither plan order nor current conversation placement owns them.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

pub(crate) mod synthesis;
pub(crate) mod todos;

use serde::{Deserialize, Serialize};

use crate::models::{
    conversations::sessions::MessageSpan,
    operations::Revision,
    projects::{learning::PlanItemId, project::ProjectId},
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct TextbookId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct ChapterId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct SectionId(pub String);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TextbookSnapshot {
    pub id: TextbookId,
    pub project_id: ProjectId,
    pub title: String,
    pub revision: Revision,
    pub chapters: Vec<Chapter>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Chapter {
    pub id: ChapterId,
    pub title: String,
    pub sections: Vec<Section>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Section {
    pub id: SectionId,
    pub title: String,
    pub markdown: String,
    pub sources: Vec<MessageSpan>,
    pub plan_items: Vec<PlanItemId>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum TextbookBase {
    Absent {},
    Existing {
        textbook_id: TextbookId,
        revision: Revision,
    },
}
