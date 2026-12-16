//! One read-only Rig tool serves both the private editor and a learner quoting
//! a frozen edition. Only the editor can inspect unpublished editorial evidence.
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
    /// Fetch the learner's edition only if a question needs more than the excerpt.
    Reader {
        /// Existing application pool. No transaction is held across model calls.
        pool: PgPool,
        /// Authenticated user and conversation, resolved by the worker.
        run: RunKey,
        /// Immutable edition the learner quoted, even if a newer edition is available.
        version: i64,
        /// The quoted section must still belong to the chat's project after a move.
        section: Uuid,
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
            Self::Reader { .. } => "Read the quoted textbook edition. Pass the excerpt key for its full section, or [] for a table of contents, then the relevant keys. Use only when the excerpt is insufficient."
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
            Self::Reader {
                pool,
                run,
                version,
                section,
            } => {
                edition = textbooks::chat_edition(pool, run.user, run.thread, *version)
                    .await
                    .map_err(|e| {
                        ToolExecutionError::not_found("Textbook unavailable.").with_source(e)
                    })?;
                if !edition.sections.iter().any(|s| s.id == *section) {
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
