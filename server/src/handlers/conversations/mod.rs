//! Manage owner-scoped thread endpoints and route generation requests to the run handlers.
use crate::middleware::User;
use crate::{
    AppState,
    models::{Error, Result, nonempty},
    services::conversations as service,
    storage::conversations::{self as store, ThreadList},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use serde_json::{Value, json};
mod admission;
mod runs;
#[cfg(test)]
mod tests;
use uuid::Uuid;
#[derive(Deserialize)]
/// Renaming requires an explicit nonempty display name.
struct Title {
    /// Required by the rename operation; omission returns title_required.
    pub title: Option<String>,
}
/// New chats start in an explicit owned project; subthreads derive membership from their root.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Create {
    /// Present when a support tab starts alongside a note or a whole conversation.
    origin: Option<store::annotations::Origin>,
    /// Omission uses the default title until the first question.
    pub title: Option<String>,
    /// Required owned live project; omission returns project_required.
    pub project_id: Option<Uuid>,
}

/// Reassign a root chat without changing any message or subthread identity.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Membership {
    /// Required owned destination project; omission returns project_required.
    pub project_id: Option<Uuid>,
}

/// Move a root chat; subthreads immediately follow because membership is stored only on the root.
async fn move_project(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Membership>,
) -> Result<Json<Value>> {
    let project = i.project_id.ok_or(Error::Invalid("project_required"))?;
    service::move_project(&s, u, id, project).await?;
    Ok(Json(store::view(&s.pool, u, id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// A fork references one completed answer in the path-selected source thread.
struct Branch {
    /// Final answer from a successfully completed run in the source thread.
    pub source_message_id: Uuid,
    /// A single contiguous selection in the rendered answer.
    selected_text: Option<String>,
    /// Visible passages in answer order, without the unselected blocks between them.
    selected_passages: Option<Vec<String>>,
    /// One position per passage in the immutable visible answer.
    source_ranges: Option<Vec<crate::models::conversation::SourceRange>>,
}
/// Thread lists use the same stable ordering, including ties between updates.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListQuery {
    /// Filter by a note in the supplied project.
    note_id: Option<Uuid>,
    /// Filter by a stable section across editions.
    section_id: Option<Uuid>,
    /// Opaque pair of the last update time and ID. It never grants access.
    cursor: Option<String>,
    /// Number of entries to return, default 30 and at most 100.
    limit: Option<u32>,
    /// Restrict the root listing to one project before applying the page limit.
    project_id: Option<Uuid>,
    /// Only the direct branches endpoint filters by an individual source answer.
    source_message_id: Option<Uuid>,
}

impl ListQuery {
    /// Read one extra row to know whether the client can continue this collection.
    async fn load(&self, state: &AppState, user: Uuid, scope: ThreadList) -> Result<Json<Value>> {
        let limit = self.limit.unwrap_or(30);
        if !(1..=100).contains(&limit) {
            return Err(Error::Invalid("invalid_limit"));
        }
        let before = match &self.cursor {
            None => None,
            Some(cursor) => Some(
                URL_SAFE_NO_PAD
                    .decode(cursor)
                    .ok()
                    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                    .ok_or(Error::Invalid("invalid_cursor"))?,
            ),
        };
        let mut items =
            store::list(&state.pool, user, scope, before, Some(i64::from(limit) + 1)).await?;
        let next = if items.len() > limit as usize {
            items.pop();
            let last = &items[limit as usize - 1];
            Some(URL_SAFE_NO_PAD.encode(json!([last["updatedAt"], last["id"]]).to_string()))
        } else {
            None
        };
        Ok(Json(json!({"items":items,"nextCursor":next})))
    }
}

/// List ordinary chats or the full subthread tree for a single project document.
async fn list(
    State(s): State<AppState>,
    User(u): User,
    Query(page): Query<ListQuery>,
) -> Result<Json<Value>> {
    let scope = match (page.project_id, page.note_id, page.section_id) {
        (Some(id), Some(note), None) => ThreadList::Note(id, note),
        (Some(id), None, Some(section)) => ThreadList::Section(id, section),
        (Some(id), None, None) => ThreadList::Project(id),
        (None, None, None) => ThreadList::Roots,
        _ => return Err(Error::Invalid("invalid_passage")),
    };
    page.load(&s, u, scope).await
}
/// Create a thread inside a project without executing an empty prompt.
async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(i): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    let project = i.project_id.ok_or(Error::Invalid("project_required"))?;
    let id = service::create(&s, u, i.title.as_deref(), project, i.origin).await?;
    Ok((
        StatusCode::CREATED,
        Json(store::view(&s.pool, u, id).await?),
    ))
}
/// Read a live thread's public identity.
async fn get(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(store::view(&s.pool, u, id).await?))
}
/// Change only the display name of a thread.
async fn rename(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Title>,
) -> Result<Json<Value>> {
    let title = i.title.ok_or(Error::Invalid("title_required"))?;
    nonempty(&title)?;
    store::rename(&s.pool, u, id, &title).await?;
    Ok(Json(store::view(&s.pool, u, id).await?))
}
/// Soft-delete a provenance subtree; no notebook operation is performed.
async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    service::delete(&s, u, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
/// Read only this thread's own timeline, not its inherited model context.
async fn messages(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    store::view(&s.pool, u, id).await?;
    // Read run states first. If completion races this read, the client either
    // subscribes to the still-active run or sees its committed final answer.
    let runs = store::run_views(&s.pool, id).await?;
    let items = store::messages(&s.pool, u, id).await?;
    let branches = store::list(&s.pool, u, ThreadList::Children(id, None), None, None).await?;
    Ok(Json(json!({
        "items":items, "runs":runs, "branches":branches, "nextBeforeSeq":null
    })))
}
/// A single choice replaces the previous vote on the same answer.
#[derive(Deserialize)]
struct Feedback {
    /// True means helpful and false means not helpful. DELETE clears either choice.
    helpful: bool,
}

/// Record only this account's feedback without sending a prompt or changing the model history.
async fn rate_answer(
    State(s): State<AppState>,
    User(user): User,
    Path((thread, message)): Path<(Uuid, Uuid)>,
    Json(vote): Json<Feedback>,
) -> Result<StatusCode> {
    store::answer_feedback(&s.pool, user, thread, message, Some(vote.helpful)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Withdraw the vote without deleting the answer.
async fn clear_feedback(
    State(s): State<AppState>,
    User(user): User,
    Path((thread, message)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    store::answer_feedback(&s.pool, user, thread, message, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Both selection modes point at one answer and create a single child thread.
async fn branch(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(i): Json<Branch>,
) -> Result<(StatusCode, Json<Value>)> {
    let passages = match (i.selected_text, i.selected_passages) {
        (Some(text), None) => vec![text],
        (None, Some(passages)) => passages,
        _ => return Err(Error::Invalid("invalid_passage")),
    };
    let child = service::branch(
        &s,
        u,
        id,
        i.source_message_id,
        &passages,
        i.source_ranges.as_deref(),
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(store::view(&s.pool, u, child).await?),
    ))
}
/// A source link points only to direct children, never to grandchildren
/// that happen to share the same root conversation.
async fn branches(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Query(page): Query<ListQuery>,
) -> Result<Json<Value>> {
    store::view(&s.pool, u, id).await?;
    page.load(&s, u, ThreadList::Children(id, page.source_message_id))
        .await
}
/// Record an explicit visit without treating metadata fetches as visits.
async fn open_thread(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    store::open_thread(&s.pool, user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Signal a conversation boundary independently of whether a reply is still streaming.
async fn leave_thread(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    crate::storage::textbooks::jobs::leave(&s.pool, user, id).await?;
    s.editor.notify_one();
    Ok(StatusCode::NO_CONTENT)
}

/// List all subthreads flat, regardless of their provenance depth.
async fn related(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Query(page): Query<ListQuery>,
) -> Result<Json<Value>> {
    let root = store::view(&s.pool, u, id).await?;
    if root["rootThreadId"] != id.to_string() {
        return Err(Error::Invalid("not_root_thread"));
    }
    page.load(&s, u, ThreadList::Related(id)).await
}

/// Register the conversations endpoints before the application adds shared API middleware.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/threads", axum::routing::get(list).post(create))
        .route("/threads/{id}/leave", axum::routing::post(leave_thread))
        .route("/threads/{id}/open", axum::routing::post(open_thread))
        .route("/threads/{id}/project", axum::routing::put(move_project))
        .route(
            "/threads/{id}",
            axum::routing::get(get).patch(rename).delete(delete),
        )
        .route("/threads/{id}/messages", axum::routing::get(messages))
        .route(
            "/threads/{thread}/messages/{message}/feedback",
            axum::routing::put(rate_answer).delete(clear_feedback),
        )
        .route(
            "/threads/{id}/branches",
            axum::routing::get(branches).post(branch),
        )
        .route("/threads/{id}/related-threads", axum::routing::get(related))
        .route("/threads/{id}/runs", axum::routing::post(runs::send))
        .route(
            "/threads/{thread}/runs/{id}/questions/{question}",
            axum::routing::post(runs::answer),
        )
        .route(
            "/threads/{thread}/runs/{id}",
            axum::routing::get(runs::get_run),
        )
        .route(
            "/threads/{thread}/runs/{id}/control",
            axum::routing::post(runs::control),
        )
        .route(
            "/threads/{thread}/runs/{id}/retries",
            axum::routing::post(runs::retry),
        )
        .route(
            "/threads/{thread}/runs/{id}/save",
            axum::routing::post(runs::save),
        )
        .route(
            "/threads/{thread}/runs/{id}/events",
            axum::routing::get(runs::events),
        )
}
