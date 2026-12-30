//! Anonymous community reading and authenticated contributions. Public requests
//! use the same routes and visibility rules as links opened from the workspace.
use crate::{
    AppState,
    middleware::User,
    models::{Error, Result, nonempty},
    storage::community::{self, topics},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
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

/// Restrict browse requests to one directory or list of discussions.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Browse {
    /// Literal search text in the selected collection.
    q: String,
    /// Result index of the next item, starting at zero.
    offset: u32,
    /// Optional study group for a discussion list.
    group: Option<Uuid>,
    /// Optional public author for a profile.
    person: Option<Uuid>,
    /// Select only the current account's subscriptions.
    following: bool,
    /// Require an existing summary on the discussion.
    explained: bool,
}

const PAGE: u32 = 20;
const LOOKAHEAD: i64 = PAGE as i64 + 1;

/// Offer a continuation only when another visible item actually exists.
fn page(mut items: Vec<Value>, offset: u32) -> Json<Value> {
    let more = items.len() > PAGE as usize;
    items.truncate(PAGE as usize);
    Json(json!({"items":items,"nextOffset":if more { offset.checked_add(PAGE) } else { None }}))
}

/// Load joined groups and subscriptions independently of public directory browsing.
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

/// Search only profiles of people who opted in.
async fn people(State(s): State<AppState>, Query(b): Query<Browse>) -> Result<Json<Value>> {
    Ok(page(
        community::people(&s.pool, b.q.trim(), b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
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

/// Browse the public group directory without exposing invitation-only groups.
async fn groups(State(s): State<AppState>, Query(b): Query<Browse>) -> Result<Json<Value>> {
    Ok(page(
        community::groups(&s.pool, b.q.trim(), b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
}

/// The founder chooses one audience for this group's entire history.
#[derive(Deserialize)]
struct NewGroup {
    /// Name shown in membership lists.
    name: String,
    /// Optional introduction for prospective learners.
    description: String,
    /// Require an invitation and membership even for reading.
    private: bool,
}

/// Create and join the group in one operation.
async fn create_group(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<NewGroup>,
) -> Result<(StatusCode, Json<Value>)> {
    nonempty(&input.name)?;
    let id = community::create_group(
        &s.pool,
        user,
        input.name.trim(),
        input.description.trim(),
        input.private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// Read the group introduction and visible roster.
async fn group(
    State(s): State<AppState>,
    session: Result<User>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(community::group(&s.pool, viewer(session)?, id).await?))
}

/// Join a public group as the current learner.
async fn join(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    community::join(&s.pool, user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Invite an existing public profile to a private group.
async fn invite(
    State(s): State<AppState>,
    User(user): User,
    Path((group, person)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    community::invite(&s.pool, user, group, person).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Decide only the pending offer addressed to this authenticated account.
async fn decide_invitation(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    method: axum::http::Method,
) -> Result<StatusCode> {
    community::decide_invitation(&s.pool, user, id, method == axum::http::Method::PUT).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Leave or revoke using the membership address.
async fn remove_member(
    State(s): State<AppState>,
    User(user): User,
    Path((group, person)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    community::remove_member(&s.pool, user, group, person).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Search visible publications, filtering by group or byline before pagination.
async fn browse(
    State(s): State<AppState>,
    session: Result<User>,
    Query(b): Query<Browse>,
) -> Result<Json<Value>> {
    let user = viewer(session)?;
    if b.following && user.is_none() {
        return Err(Error::Unauthorized);
    }
    let filter = topics::Filter {
        group: b.group,
        person: b.person,
        following: b.following,
        explained: b.explained,
    };
    Ok(page(
        topics::list(&s.pool, user, filter, b.q.trim(), b.offset, LOOKAHEAD).await?,
        b.offset,
    ))
}

/// Optional stable revision requested by an existing citation.
#[derive(Deserialize)]
struct Edition {
    /// Omit to display the most recent explanation beside the discussion.
    version: Option<i32>,
}

/// Read a complete discussion at its stable link.
async fn topic(
    State(s): State<AppState>,
    session: Result<User>,
    Path(id): Path<Uuid>,
    Query(query): Query<Edition>,
) -> Result<Json<Value>> {
    let data = topics::read(&s.pool, viewer(session)?, id, query.version).await?;
    if query.version.is_some() && data["summary"].is_null() {
        return Err(Error::NotFound);
    }
    Ok(Json(data))
}

/// Only explicitly submitted public or group content is stored. The private
/// source document and its metadata are not part of the publication contract.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Publication {
    /// Group audience, or public under the author's name when omitted.
    group_id: Option<Uuid>,
    /// Optional discussion inspiring this post.
    source_id: Option<Uuid>,
    /// Independent title shown in community listings.
    title: String,
    /// Standalone text approved by the author.
    markdown: String,
}

/// Require a nonempty passage. Private editor files cannot be served by a community URL.
fn passage(markdown: &str) -> Result<()> {
    nonempty(markdown)?;
    if crate::services::files::contains_private_image(markdown) {
        return Err(Error::Invalid("private_community_image"));
    }
    Ok(())
}

/// Publish the reviewed snapshot without any write to its original.
async fn publish(
    State(s): State<AppState>,
    User(user): User,
    Json(input): Json<Publication>,
) -> Result<(StatusCode, Json<Value>)> {
    nonempty(&input.title)?;
    passage(&input.markdown)?;
    let id = topics::publish(
        &s.pool,
        user,
        input.group_id,
        input.source_id,
        input.title.trim(),
        &input.markdown,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// A direct response to the root or one of its replies.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reply {
    /// The preceding reply in this branch. Omit for a root response.
    parent_id: Option<Uuid>,
    /// Optional selected passage from the parent.
    quote: Option<String>,
    /// Contributor's response, separate from the quotation.
    markdown: String,
}

/// Attach an attributed response to a discussion.
async fn reply(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    Json(input): Json<Reply>,
) -> Result<(StatusCode, Json<Value>)> {
    passage(&input.markdown)?;
    if let Some(quote) = &input.quote {
        passage(quote)?;
    }
    let id = topics::reply(
        &s.pool,
        user,
        id,
        input.parent_id,
        input.quote.as_deref(),
        &input.markdown,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// A complete replacement of the shared explanation.
#[derive(Deserialize)]
struct Explanation {
    /// Revision the editor started from, zero for the first one.
    version: i32,
    /// The revised text, distinct from the original discussion.
    markdown: String,
}

/// Append a version while preserving previous citations.
async fn summarize(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    Json(input): Json<Explanation>,
) -> Result<StatusCode> {
    passage(&input.markdown)?;
    topics::summarize(&s.pool, user, id, input.version, &input.markdown).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Withdraw the caller's original publication without removing other contributions.
async fn withdraw(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    topics::withdraw(&s.pool, user, id, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Withdraw just the selected response, leaving its children reachable.
async fn withdraw_reply(
    State(s): State<AppState>,
    User(user): User,
    Path((topic, reply)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    topics::withdraw(&s.pool, user, topic, Some(reply)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Mount public reads and session-only contributions under the common API origin checks.
pub(super) fn router() -> Router<AppState> {
    let routes = Router::new()
        .route("/me", get(mine).put(save_profile))
        .route("/people", get(people))
        .route("/people/{id}", get(person))
        .route("/people/{id}/follow", put(follow).delete(follow))
        .route("/groups", get(groups).post(create_group))
        .route("/groups/{id}", get(group))
        .route("/groups/{id}/join", put(join))
        .route(
            "/invitations/{id}",
            put(decide_invitation).delete(decide_invitation),
        )
        .route(
            "/groups/{id}/members/{person}",
            put(invite).delete(remove_member),
        )
        .route("/topics", get(browse).post(publish))
        .route("/topics/{id}", get(topic).delete(withdraw))
        .route("/topics/{id}/replies", post(reply))
        .route("/topics/{id}/replies/{reply}", delete(withdraw_reply))
        .route("/topics/{id}/summary", put(summarize));
    Router::new().nest("/community", routes)
}
