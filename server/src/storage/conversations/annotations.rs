//! Workspace origins organize subthreads. Per-question references independently
//! resolve the primary document inside the authenticated project's transaction.
use super::{display_text, insert, lock_root};
use crate::models::{
    Error, Result,
    conversation::{Primary, SourceRange, validate_excerpt},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

/// The source of a new session. Section and answer selections already
/// have dedicated admission routes with their own edition and message checks.
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Origin {
    /// Link to a whole chat without manufacturing an assistant answer.
    Chat { thread_id: Uuid },
    /// Start a private root from a public conversation or book.
    Community {
        /// Immutable public share to read when the first prompt is submitted.
        share_id: Uuid,
        /// The public conversation, an individual reply or a textbook section.
        anchor: crate::models::community::Anchor,
    },
    /// Preserve a note location separately from the evolving document.
    Note {
        /// Project note being read.
        note_id: Uuid,
        /// Optimistic version of the displayed note.
        version: i64,
        /// None selects the entire note.
        quote: Option<String>,
        /// Ordered UTF-16 spans corresponding to a nonempty quote.
        source_ranges: Option<Vec<SourceRange>>,
    },
}

/// Read the exact version selected by its owner for a discussion.
async fn note(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    version: i64,
) -> Result<(String, String)> {
    sqlx::query_as("SELECT title,markdown FROM swartz.notes WHERE id=$1 AND owner_id=$2 AND version=$3 AND deleted_at IS NULL")
    .bind(id).bind(user).bind(version).fetch_optional(db).await?.ok_or(Error::Invalid("invalid_passage"))
}

/// Create a source link and an empty session atomically. Only a submitted question
/// consumes model resources. A full-history session follows its parent's lifecycle.
pub(crate) async fn start(
    db: &mut PgConnection,
    user: Uuid,
    project: Uuid,
    origin: Origin,
) -> Result<Uuid> {
    let id = Uuid::new_v4();
    match origin {
        Origin::Chat { thread_id } => {
            lock_root(db, user, thread_id).await?;
            // An attached document changes the root's context, not its ability to host children.
            sqlx::query("INSERT INTO swartz.threads(id,owner_id,title,root_thread_id,source_thread_id)
                SELECT $1,owner_id,title,id,id FROM swartz.threads
                WHERE id=$2 AND owner_id=$3 AND project_id=$4 AND root_thread_id=id AND deleted_at IS NULL RETURNING id")
                .bind(id).bind(thread_id).bind(user).bind(project).fetch_optional(db).await?.ok_or(Error::NotFound)?;
        }
        Origin::Community { share_id, anchor } => {
            // Resolve against the public copy, even for the original publisher.
            // A withdrawal only removes the link, not the learner's private quotation.
            let snapshot = crate::storage::community::shares::material(db, share_id).await?;
            let quote = snapshot.passage(anchor)?;
            sqlx::query("INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id,source_share_id,shared_context)
                         VALUES($1,$2,'New chat',$3,$1,$4,$5)")
                .bind(id).bind(user).bind(project).bind(share_id).bind(quote).execute(db).await?;
        }
        Origin::Note {
            note_id,
            version,
            quote,
            source_ranges,
        } => {
            let (title, markdown) = note(db, user, note_id, version).await?;
            match (&quote, &source_ranges) {
                (Some(text), Some(ranges)) => validate_excerpt(&markdown, text, ranges)?,
                (None, None) => {}
                _ => return Err(Error::Invalid("invalid_passage")),
            }
            insert(db, user, id, &title, Some(project), None, json!([])).await?;
            sqlx::query("INSERT INTO swartz.note_quotes(thread_id,note_id,version,quote,source_ranges) VALUES ($1,$2,$3,$4,$5)")
              .bind(id).bind(note_id).bind(version).bind(quote).bind(source_ranges.map(sqlx::types::Json)).execute(db).await?;
        }
    }
    Ok(id)
}

/// Capture the main view once at admission. Retries reuse the accepted snapshot,
/// while a later question may reference a completely different primary view.
pub(crate) async fn resolve(
    db: &mut PgConnection,
    user: Uuid,
    thread: Uuid,
    primary: &Primary,
) -> Result<Value> {
    match *primary {
        Primary::None => Ok(json!(primary)),
        Primary::Chat { thread_id } => {
            if thread_id == thread {
                return Err(Error::Invalid("invalid_passage"));
            }
            let (project, ..) =
                crate::storage::projects::chat_context(&mut *db, user, thread).await?;
            let title:String=sqlx::query_scalar("SELECT title FROM swartz.threads WHERE id=$1 AND owner_id=$2 AND project_id=$3 AND root_thread_id=id AND deleted_at IS NULL")
              .bind(thread_id).bind(user).bind(project).fetch_optional(&mut *db).await?.ok_or(Error::NotFound)?;
            let rows = sqlx::query_as::<_, (String, Value)>(
                "SELECT kind,native_message FROM swartz.current_messages
                WHERE thread_id=$1 AND kind IN ('user','assistant') ORDER BY seq",
            )
            .bind(thread_id)
            .fetch_all(db)
            .await?;
            let mut history = Vec::new();
            for (role, native) in rows {
                let text = display_text(native, None)?;
                if !text.is_empty() {
                    history.push(json!({"role":role,"text":text}));
                }
            }
            Ok(json!({"kind":"chat","threadId":thread_id,"title":title,"messages":history}))
        }
        Primary::Note {
            note_id,
            version,
            ref draft,
        } => {
            let (title, markdown) = note(db, user, note_id, version).await?;
            Ok(
                json!({"kind":"note","noteId":note_id,"version":version,"title":title,
                "markdown":draft.as_deref().unwrap_or(&markdown)}),
            )
        }
        Primary::Section {
            section_id,
            version,
        } => {
            let source = crate::storage::textbooks::ChatEdition::Section {
                version,
                section: section_id,
            };
            let edition =
                crate::storage::textbooks::chat_edition(db, user, thread, &source).await?;
            let section = edition
                .sections
                .into_iter()
                .find(|s| s.id == section_id)
                .ok_or(Error::Invalid("invalid_passage"))?;
            Ok(
                json!({"kind":"section","sectionId":section_id,"version":version,"book":edition.title,
                "title":section.title,"markdown":section.markdown}),
            )
        }
    }
}
