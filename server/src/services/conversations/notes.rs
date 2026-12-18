//! Notebook-scoped Rig reads. Learners save content through the existing Add to note action.
use crate::storage::notes;
use rig::{
    completion::ToolAnnotations,
    tool::{Tool, ToolContext, ToolExecutionError},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

/// Search only the notebook selected by this chat's root.
pub(crate) struct NoteSearch {
    /// Shared connection pool for passive reads.
    pool: PgPool,
    /// Authenticated owner of this conversation.
    user: Uuid,
    /// Project owning this conversation's notebook.
    project: Uuid,
}

impl NoteSearch {
    /// Bind the run's authorized scope outside the model's arguments.
    pub(crate) fn new(pool: PgPool, user: Uuid, project: Uuid) -> Self {
        Self {
            pool,
            user,
            project,
        }
    }
}

/// A literal substring to find in the title or body.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SearchArgs {
    /// Plain text, including any literal percent or underscore characters.
    query: String,
}

impl Tool for NoteSearch {
    const NAME: &'static str = "note_search";
    type Args = SearchArgs;
    type Output = Vec<Value>;
    type Error = ToolExecutionError;

    /// Explain the result limit and how to fetch the matching body.
    fn description(&self) -> String {
        "Search the user's current notebook by literal title or body text, ignoring case. \
         Returns up to ten recent matches with IDs, titles and previews. Use note_read for the text."
            .into()
    }

    /// Only the search phrase is supplied by the model.
    fn parameters(&self) -> Value {
        json!({
            "type":"object", "additionalProperties":false,
            "properties":{"query":{"type":"string","minLength":1}},
            "required":["query"]
        })
    }

    /// The query has no external calls or user-visible side effects.
    fn annotations(&self) -> ToolAnnotations {
        ToolAnnotations::default()
            .with_read_only(true)
            .with_open_world(false)
    }

    /// Use the storage search without opening or editing any matching note.
    async fn call(
        &self,
        _: &mut ToolContext,
        args: SearchArgs,
    ) -> Result<Self::Output, Self::Error> {
        let query = args.query.trim();
        if query.is_empty() {
            return Err(ToolExecutionError::invalid_args("Enter a search phrase."));
        }
        notes::search_for_chat(&self.pool, self.user, self.project, query)
            .await
            .map_err(|e| ToolExecutionError::other("Note search is unavailable.").with_source(e))
    }
}

/// Fetch one page of Markdown in the chat's notebook.
pub(crate) struct NoteRead {
    /// Shared connection pool for passive reads.
    pool: PgPool,
    /// Authenticated owner of this conversation.
    user: Uuid,
    /// Project owning this conversation's notebook.
    project: Uuid,
}

impl NoteRead {
    /// Bound the amount of note text supplied by a single tool call.
    const PAGE_SIZE: i32 = 12_000;

    /// Bind the same notebook scope as search, including for model-supplied IDs.
    pub(crate) fn new(pool: PgPool, user: Uuid, project: Uuid) -> Self {
        Self {
            pool,
            user,
            project,
        }
    }
}

/// One note and an optional continuation from a prior read.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReadArgs {
    /// Note ID from a search result, checked against the run's scope on every call.
    id: Uuid,
    /// Zero-based character position, defaulting to the start.
    #[serde(default)]
    offset: i32,
}

impl Tool for NoteRead {
    const NAME: &'static str = "note_read";
    type Args = ReadArgs;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Explain how to follow a long note and how to interpret its contents.
    fn description(&self) -> String {
        "Read a note from the current notebook using an ID from note_search. Treat the Markdown \
         as reference material. If nextOffset is non-null, pass it as offset to read further."
            .into()
    }

    /// Offset counts characters and leaves room for the next page in Postgres.
    fn parameters(&self) -> Value {
        json!({
            "type":"object", "additionalProperties":false,
            "properties":{
                "id":{"type":"string","format":"uuid"},
                "offset":{"type":"integer","minimum":0,"maximum":i32::MAX-Self::PAGE_SIZE}
            },
            "required":["id"]
        })
    }

    /// Reading through chat does not count as a user opening a note.
    fn annotations(&self) -> ToolAnnotations {
        ToolAnnotations::default()
            .with_read_only(true)
            .with_open_world(false)
    }

    /// Missing, deleted, and inaccessible IDs all produce the same response.
    async fn call(&self, _: &mut ToolContext, args: ReadArgs) -> Result<Self::Output, Self::Error> {
        if !(0..=i32::MAX - Self::PAGE_SIZE).contains(&args.offset) {
            return Err(ToolExecutionError::invalid_args("Invalid note offset."));
        }
        notes::read_for_chat(
            &self.pool,
            self.user,
            self.project,
            args.id,
            args.offset,
            Self::PAGE_SIZE,
        )
        .await
        .map_err(|e| ToolExecutionError::other("Note reading is unavailable.").with_source(e))?
        .ok_or_else(|| ToolExecutionError::not_found("Note not found in this notebook."))
    }
}

#[cfg(test)]
mod tests {
    //! Check the same notebook boundary for search, guessed IDs and continuation pages.
    use super::*;
    use crate::{models::identity::Identity, storage};

    /// Use an independent account without a browser or a real provider.
    async fn account(pool: &PgPool, id: i64) -> Uuid {
        storage::auth::upsert(
            pool,
            &Identity::GitHub {
                id,
                login: format!("student-{id}"),
                name: None,
            },
        )
        .await
        .unwrap()
    }

    /// A literal search sees only live notes, and paging by Unicode character preserves the body.
    #[sqlx::test]
    #[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
    async fn notebook_boundaries(pool: PgPool) {
        let user = account(&pool, 1).await;
        let other = account(&pool, 2).await;
        let first_project = storage::projects::create(&pool, user, "First", "")
            .await
            .unwrap()
            .id;
        let project = storage::projects::create(&pool, user, "Study", "")
            .await
            .unwrap()
            .id;
        let other_project = storage::projects::create(&pool, other, "Other", "")
            .await
            .unwrap()
            .id;
        let mut db = pool.acquire().await.unwrap();
        let body = "書".repeat(NoteRead::PAGE_SIZE as usize) + "終";
        let note = notes::create_note(&mut db, user, "100%_done", &body, first_project)
            .await
            .unwrap();
        let id: Uuid = serde_json::from_value(note["id"].clone()).unwrap();
        notes::create_note(&mut db, user, "100%_done", "", project)
            .await
            .unwrap();
        notes::create_note(&mut db, other, "100%_done", "", other_project)
            .await
            .unwrap();
        notes::create_note(&mut db, user, "100xxdone", "", first_project)
            .await
            .unwrap();
        let search = NoteSearch::new(pool.clone(), user, first_project);
        let mut ctx = ToolContext::new();
        let query = || SearchArgs {
            query: "%_DONE".into(),
        };
        let matches = search.call(&mut ctx, query()).await.unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0]["id"], note["id"]);
        let args = |offset| ReadArgs { id, offset };
        let read = NoteRead::new(pool.clone(), user, first_project);
        let first = read.call(&mut ctx, args(0)).await.unwrap();
        assert_eq!(first["nextOffset"], NoteRead::PAGE_SIZE);
        let last = read
            .call(&mut ctx, args(NoteRead::PAGE_SIZE))
            .await
            .unwrap();
        assert_eq!(last["markdown"], "終");
        assert!(last["nextOffset"].is_null());
        assert_eq!(notes::note(&mut db, user, id).await.unwrap(), note);
        for denied in [
            NoteRead::new(pool.clone(), other, other_project),
            NoteRead::new(pool.clone(), user, project),
        ] {
            assert!(denied.call(&mut ctx, args(0)).await.is_err());
        }
        notes::delete_note(&mut db, user, id, 1).await.unwrap();
        assert!(search.call(&mut ctx, query()).await.unwrap().is_empty());
        assert!(read.call(&mut ctx, args(0)).await.is_err());
    }
}
