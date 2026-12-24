//! Readers can inspect a passage or review the edition behind a table of
//! contents. Only the private editor can inspect unpublished editorial evidence.
use crate::{
    models::{conversation::RunKey, textbook::Manuscript},
    storage::textbooks,
};
use rig::{
    completion::ToolAnnotations,
    tool::{Tool, ToolContext, ToolExecutionError},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

/// The host chooses the only readable book. The model supplies section keys only.
pub(crate) enum ReadSections {
    /// Snapshot already loaded for the current editorial job.
    Editor(Arc<Manuscript>),
    /// Fetch the learner's edition only when a question needs more context.
    Reader {
        /// Existing application pool. No transaction is held across model calls.
        pool: PgPool,
        /// Authenticated user and conversation, resolved by the worker.
        run: RunKey,
        /// A direct excerpt pins its version and section. Otherwise storage
        /// resolves the original outline through the discussion's root thread.
        passage: Option<(i64, Uuid)>,
    },
}

/// Request related sections together or discover the reader's outline with an empty list.
#[derive(Deserialize)]
pub(crate) struct Reading {
    /// Stable keys from the supplied table of contents, independent of numbering.
    keys: Vec<String>,
}

impl Tool for ReadSections {
    const NAME: &'static str = "read_sections";
    type Args = Reading;
    type Output = Vec<Value>;
    type Error = ToolExecutionError;

    /// Describe only the capabilities available in the current role.
    fn description(&self) -> String {
        match self {
            Self::Editor(_) => "Read the complete current Markdown and evidence of related sections. Pass keys from currentBook.sections together.",
            Self::Reader { .. } => "Read the selected textbook edition. Use [] to discover section keys and levels. Pass relevant keys together to read the published Markdown for those headings only."
        }.into()
    }

    /// No identity or connection information is accepted from the model.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["keys"],
            "properties":{"keys":{"type":"array","items":{"type":"string"}}}})
    }

    /// Neither role can mutate a document or contact an external service.
    fn annotations(&self) -> ToolAnnotations {
        ToolAnnotations::default()
            .with_read_only(true)
            .with_open_world(false)
    }

    /// Keep the manuscript order when the model requests several passages.
    async fn call(
        &self,
        _: &mut ToolContext,
        args: Reading,
    ) -> std::result::Result<Self::Output, Self::Error> {
        let edition;
        let book = match self {
            Self::Editor(book) => book.as_ref(),
            Self::Reader { pool, run, passage } => {
                edition = textbooks::chat_edition(pool, run.user, run.thread, passage.map(|p| p.0))
                    .await
                    .map_err(|e| {
                        ToolExecutionError::not_found("Textbook unavailable.").with_source(e)
                    })?;
                if let Some((_, section)) = passage
                    && !edition.sections.iter().any(|s| s.id == *section)
                {
                    return Err(ToolExecutionError::not_found(
                        "The quoted section is unavailable.",
                    ));
                }
                &edition
            }
        };
        let outline = args.keys.is_empty() && matches!(self, Self::Reader { .. });
        Ok(book
            .sections
            .iter()
            .filter(|s| outline || args.keys.contains(&s.key))
            .map(|s| match self {
                Self::Editor(_) => json!({"key":s.key,"markdown":s.markdown,"evidence":s.evidence}),
                Self::Reader { .. } if outline => {
                    json!({"key":s.key,"title":s.title,"level":s.level})
                }
                Self::Reader { .. } => json!({"key":s.key,"title":s.title,"markdown":s.markdown}),
            })
            .collect())
    }
}
