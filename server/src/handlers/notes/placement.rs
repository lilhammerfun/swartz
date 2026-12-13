//! Read-only excerpt placement. The editor supplies unsaved previews and block
//! boundaries. Only an explicit confirmation in that editor changes a document.
use crate::{
    AppState,
    clients::llm,
    middleware::User,
    models::{Error, Result, nonempty},
    services::connections,
    storage,
};
use axum::{Json, extract::State};
use pulldown_cmark::{Event, Parser, Tag};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use uuid::Uuid;

/// A model choice and the exact text being previewed for insertion.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Placement {
    /// The current project's notebook, or Default when absent.
    project_id: Option<Uuid>,
    /// Account-owned model connection chosen in this chat.
    connection_id: Uuid,
    /// Native model identifier within that connection.
    model_id: String,
    /// Selected passage or complete answer, optionally including the question.
    excerpt: String,
    /// Choose a note first, then resolve the position in its actual editor draft.
    #[serde(flatten)]
    target: Target,
}

/// Each request makes at most one model call and returns a choice for this preview only.
#[derive(Deserialize)]
#[serde(
    tag = "step",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Target {
    Note {
        /// Unsaved outlines keyed by note ID. Ignore entries outside the live notebook.
        drafts: HashMap<Uuid, Outline>,
    },
    Position {
        /// Owned target whose membership must still match the requested project.
        note_id: Uuid,
        /// Ordered snippets for complete top-level Markdown blocks in the local draft.
        blocks: Vec<String>,
    },
}

/// Summarize a draft without sending the entire document to the provider.
#[derive(Deserialize, serde::Serialize)]
struct Outline {
    /// Current display title.
    title: String,
    /// Short beginning of the note, matching the library's source preview.
    preview: String,
    /// Section names in document order, excluding fenced examples.
    headings: Vec<String>,
}

impl Outline {
    /// Extract headings from saved Markdown before contacting the provider.
    fn saved(title: String, markdown: &str) -> Self {
        let headings = Parser::new(markdown)
            .into_offset_iter()
            .filter_map(|(event, range)| match event {
                Event::Start(Tag::Heading { .. }) => {
                    Some(markdown[range].trim().chars().take(120).collect())
                }
                _ => None,
            })
            .collect();
        Self {
            title,
            preview: markdown.chars().take(240).collect(),
            headings,
        }
    }
}

/// Keep note IDs and credential metadata out of the prompt. Resolve ownership
/// before inference and release the database connection during provider I/O.
pub(super) async fn suggest(
    State(state): State<AppState>,
    User(user): User,
    Json(input): Json<Placement>,
) -> Result<Json<Value>> {
    nonempty(&input.excerpt)?;
    nonempty(&input.model_id)?;
    let connection =
        storage::connections::credential(&state.pool, user, input.connection_id).await?;
    let key = connections::open(
        &state.config.encryption_key,
        user,
        input.connection_id,
        &connection.encrypted_api_key,
    )?;
    let (task, choices, ids) = match input.target {
        Target::Note { mut drafts } => {
            let candidates =
                storage::notes::placement_candidates(&state.pool, user, input.project_id).await?;
            let (ids, choices): (Vec<_>, Vec<_>) = candidates
                .into_iter()
                .map(|(id, title, body)| {
                    let outline = drafts
                        .remove(&id)
                        .unwrap_or_else(|| Outline::saved(title, &body));
                    (id, json!(outline))
                })
                .unzip();
            if choices.is_empty() {
                return Ok(Json(json!({"noteId": null})));
            }
            (
                "Pick the note that best fits the excerpt's subject using titles, previews and outlines. \
              Choose 0 for a new note if none fits.",
                choices,
                Some(ids),
            )
        }
        Target::Position { note_id, blocks } => {
            let note =
                storage::notes::note(&mut *state.pool.acquire().await?, user, note_id).await?;
            if note["projectId"] != json!(input.project_id) {
                return Err(Error::NotFound);
            }
            (
                "Pick the block AFTER which this excerpt belongs. Each choice is a Markdown block snippet in reading order. \
              Prefer the end of the most relevant passage, before the next unrelated section. \
              Pick the last block if uncertain. Choose 0 only to insert before the first block.",
                blocks.into_iter().map(Value::String).collect(),
                None,
            )
        }
    };
    let index = llm::choose_location(
        &connection.provider_id,
        &input.model_id,
        key,
        state.model_transport,
        task,
        &input.excerpt,
        &choices,
    )
    .await?;
    Ok(Json(match ids {
        Some(ids) => json!({"noteId":index.checked_sub(1).map(|i| ids[i])}),
        None => json!({"index":index}),
    }))
}
