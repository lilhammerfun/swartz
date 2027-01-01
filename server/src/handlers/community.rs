//! Public, read-only community snapshots and signed-in sharing operations.
//! Source selection always requires the owner. Anonymous reads expose only
//! the immutable copy and voluntarily published bylines.
use crate::{
    AppState,
    middleware::User,
    models::{
        Error, Result,
        community::{Feed, Revision, Source},
        nonempty,
        project::Project,
    },
    services::community as service,
    storage::{
        community::{self, shares, snapshots},
        textbooks::images,
    },
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{Method, StatusCode, header},
    response::IntoResponse,
    routing::{delete, get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// A missing or expired login allows public reading. Database errors still reach the reader.
fn viewer(session: Result<User>) -> Result<Option<Uuid>> {
    match session {
        Ok(User(user)) => Ok(Some(user)),
        Err(Error::Unauthorized) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Public search and pagination. Signed-in filters never accept an account ID.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Browse {
    /// Literal search text in the selected collection.
    q: String,
    /// Result index of the next item, starting at zero.
    offset: u32,
    /// Public byline filter.
    person: Option<Uuid>,
    /// Only shares directly derived from this public source.
    source: Option<Uuid>,
    /// Choose the main feed, catalog or a personal collection.
    view: Feed,
}

const PAGE: u32 = 20;
const LOOKAHEAD: i64 = PAGE as i64 + 1;

/// Offer a continuation only when another visible item actually exists.
fn page(mut items: Vec<Value>, offset: u32) -> Json<Value> {
    let more = items.len() > PAGE as usize;
    items.truncate(PAGE as usize);
    Json(json!({"items":items,"nextOffset":if more { offset.checked_add(PAGE) } else { None }}))
}

/// Resolve the public byline and private subscriptions of the current reader.
async fn mine(State(s): State<AppState>, User(user): User) -> Result<Json<Value>> {
    Ok(Json(community::mine(&s.pool, user).await?))
}

/// Public, user-supplied byline. No implicit connection to login labels or learning memory.
#[derive(Deserialize)]
struct Profile {
    /// Public name chosen by the learner.
    name: String,
    /// Public interests and introduction, possibly empty.
    bio: String,
}

/// Opt into a public page or edit the existing byline in place.
async fn save_profile(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<Profile>,
) -> Result<Json<Value>> {
    nonempty(&input.name)?;
    let id = community::save_profile(&s.pool, user, input.name.trim(), input.bio.trim()).await?;
    Ok(Json(json!({"id":id})))
}

/// Resolve a community identity without loading its owner's session.
async fn person(State(s): State<AppState>, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    Ok(Json(community::person(&s.pool, id).await?))
}

/// Save or remove a private subscription without publishing a profile.
async fn follow(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    method: axum::http::Method,
) -> Result<StatusCode> {
    community::follow(&s.pool, user, id, method == axum::http::Method::PUT).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// List private sources available for preview, with no message or chapter bodies.
async fn sources(
    State(s): State<AppState>,
    User(user): User,
    Query(b): Query<Browse>,
) -> Result<Json<Value>> {
    Ok(page(
        snapshots::sources(&s.pool, user, b.q.trim(), b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
}

/// Preview exactly the content that can be submitted, including the public origin.
async fn preview(
    State(s): State<AppState>,
    User(user): User,
    Json(source): Json<Source>,
) -> Result<Json<Value>> {
    let (content, revision, parent) = service::preview(&s.pool, user, source).await?;
    Ok(Json(
        json!({"content":content,"revision":revision,"sourceId":parent}),
    ))
}

/// Only a source identity, its reviewed revision and an introduction come from the browser.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publication {
    /// An owned session or a selected edition.
    source: Source,
    /// Position observed at preview time.
    revision: Revision,
    /// Optional explanation by the sharer, separate from the source.
    #[serde(default)]
    thought: String,
}

/// Publish an independent snapshot after checking for private edits.
async fn publish(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<Publication>,
) -> Result<(StatusCode, Json<Value>)> {
    let id = service::publish(&s.pool, user, input.source, &input.revision, &input.thought).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// List shares without sending a complete book or history in the feed.
async fn browse(
    State(s): State<AppState>,
    session: Result<User>,
    Query(b): Query<Browse>,
) -> Result<Json<Value>> {
    let user = viewer(session)?;
    if user.is_none() && matches!(b.view, Feed::Following | Feed::Saved | Feed::Mine) {
        return Err(Error::Unauthorized);
    }
    let filter = shares::Filter {
        view: b.view,
        person: b.person,
        source: b.source,
        query: b.q.trim(),
    };
    Ok(page(
        shares::list(&s.pool, user, filter, b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
}

/// Open one immutable share at the same public address for all readers.
async fn read(
    State(s): State<AppState>,
    session: Result<User>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(shares::read(&s.pool, viewer(session)?, id).await?))
}

/// Withdraw only the publisher's own snapshot and associated interactions.
async fn withdraw(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    shares::withdraw(&s.pool, user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Start a new private project from a complete edition, never an isolated section.
async fn study(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<(StatusCode, Json<Project>)> {
    Ok((
        StatusCode::CREATED,
        Json(service::study(&s.pool, user, id).await?),
    ))
}

/// A public original is reachable only through a share that displays it.
async fn image(
    State(s): State<AppState>,
    Path((id, image)): Path<(Uuid, Uuid)>,
) -> Result<impl IntoResponse> {
    let (mime, data) = images::shared(&s.pool, id, image).await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        data,
    ))
}

/// Like and unlike affect the current account only.
async fn like(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    method: Method,
) -> Result<StatusCode> {
    shares::like(&s.pool, user, id, method == Method::PUT).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Comments are public text with no access to drafts or private resources.
#[derive(Deserialize)]
struct Comment {
    /// The reader's own message, rendered as plain text.
    body: String,
}

/// Append one public comment under the learner's opt-in community identity.
async fn comment(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    Json(input): Json<Comment>,
) -> Result<(StatusCode, Json<Value>)> {
    nonempty(&input.body)?;
    let id = shares::comment(&s.pool, user, id, input.body.trim()).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// Comment links can address an item older than the newest page.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Comments {
    /// Start of the requested page.
    offset: u32,
    /// Place this public comment first, only within its own share.
    focus: Option<Uuid>,
}

/// Page public comments on demand.
async fn comments(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Query(b): Query<Comments>,
) -> Result<Json<Value>> {
    Ok(page(
        shares::comments(&s.pool, id, b.focus, b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
}

/// Withdraw a comment without changing the author's original share.
async fn remove_comment(
    State(s): State<AppState>,
    User(user): User,
    Path((id, comment)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    shares::remove_comment(&s.pool, user, id, comment).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Use the common session extractor and same-origin mutation middleware.
pub(super) fn router() -> Router<AppState> {
    let routes = Router::new()
        .route("/me", get(mine).put(save_profile))
        .route("/people/{id}", get(person))
        .route("/people/{id}/follow", put(follow).delete(follow))
        .route("/sources", get(sources))
        .route("/preview", post(preview))
        .route("/shares", get(browse).post(publish))
        .route("/shares/{id}", get(read).delete(withdraw))
        .route("/shares/{id}/study", post(study))
        .route("/shares/{id}/images/{image}", get(image))
        .route("/shares/{id}/like", put(like).delete(like))
        .route("/shares/{id}/comments", get(comments).post(comment))
        .route("/shares/{id}/comments/{comment}", delete(remove_comment));
    Router::new().nest("/community", routes)
}
