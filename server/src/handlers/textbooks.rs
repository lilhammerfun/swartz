//! Authenticated textbook reading, settings, editorial decisions and discussions.
use crate::{
    AppState,
    middleware::User,
    models::{
        Result,
        textbook::{Selection, Settings},
    },
    services::authoring,
    storage::{jobs, textbooks},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Opening history never switches the current manuscript.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edition {
    /// Latest when omitted.
    version: Option<i64>,
}

/// Read the book and all available navigation for the selected edition.
async fn read(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Query(q): Query<Edition>,
) -> Result<Json<Value>> {
    Ok(Json(
        textbooks::read(&s.pool, user, project, q.version).await?,
    ))
}

/// Return a compact, ordered list without transferring the manuscript.
async fn sections(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(textbooks::sections(&s.pool, user, project).await?))
}

/// Record the visible heading against the snapshot the reader opened.
async fn open_section(
    State(s): State<AppState>,
    User(user): User,
    Path((project, version, section)): Path<(Uuid, i64, Uuid)>,
) -> Result<StatusCode> {
    textbooks::open_section(&s.pool, user, project, section, version).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A lightweight progress view for chat and the reader, without any book text.
async fn status(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(
        jobs::list(&s.pool, user, project, jobs::View::Workspace).await?,
    ))
}

/// The message IDs belong to the visible answer. Optional quotes narrow it further.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Systematize {
    /// Ordered saved assistant messages, excluding tools and earlier answers.
    message_ids: Vec<Uuid>,
    /// Visible text in reading order, omitted for the complete Markdown answer.
    passages: Option<Vec<String>>,
}

/// Acknowledge submission independently of the background editor's eventual decision.
async fn systematize(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(input): Json<Systematize>,
) -> Result<(StatusCode, Json<Value>)> {
    let queued = textbooks::jobs::systematize(
        &s.pool,
        user,
        project,
        &input.message_ids,
        input.passages.as_deref(),
    )
    .await?;
    if queued {
        s.editor.notify_one();
    }
    Ok((StatusCode::ACCEPTED, Json(json!({"queued":queued}))))
}

/// The whole project is the source. No client-authored goal or outline is accepted.
async fn generate(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<StatusCode> {
    textbooks::generation::start(&s.pool, user, project).await?;
    s.editor.notify_one();
    Ok(StatusCode::NO_CONTENT)
}

/// Return the project settings page including read-only notes for published editions.
async fn preferences(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(textbooks::preferences(&s.pool, user, project).await?))
}

/// Store automatic admission, the optional editor model and outline depth.
async fn configure(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(prefs): Json<Settings>,
) -> Result<StatusCode> {
    textbooks::configure(&s.pool, user, project, prefs).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The job ID pins the complete proposed revision. The request carries only
/// a decision and cannot replace any component of the displayed draft.
async fn decide(
    State(s): State<AppState>,
    User(user): User,
    Path((project, id)): Path<(Uuid, Uuid)>,
    Json(action): Json<authoring::Action>,
) -> Result<StatusCode> {
    authoring::decide(&s.pool, user, project, id, action).await?;
    s.editor.notify_one();
    Ok(StatusCode::NO_CONTENT)
}

/// A contents discussion refers to a whole snapshot, a passage has a validated selection.
#[derive(Deserialize)]
#[serde(untagged)]
enum Target {
    Passage(Selection),
    Contents(Contents),
}

/// The client cannot replace a contents annotation with arbitrary text.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Contents {
    /// Internal snapshot key visible at the time of the click.
    version: i64,
}

/// Return the same thread projection used by ordinary chat navigation.
async fn discuss(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(target): Json<Target>,
) -> Result<(StatusCode, Json<Value>)> {
    let (version, selection) = match target {
        Target::Contents(input) => (input.version, None),
        Target::Passage(input) => (input.version, Some(input)),
    };
    let id = textbooks::discuss(&s.pool, user, project, version, selection).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// The project determines the private workspace. Public publishing is separate.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects/{id}/textbook", get(read))
        .route("/projects/{id}/textbook/sections", get(sections))
        .route(
            "/projects/{id}/textbook/revisions/{version}/sections/{section}/open",
            post(open_section),
        )
        .route("/projects/{id}/textbook/status", get(status))
        .route(
            "/projects/{id}/textbook/settings",
            get(preferences).put(configure),
        )
        .route("/projects/{id}/textbook/generate", post(generate))
        .route("/projects/{id}/textbook/systematize", post(systematize))
        .route("/projects/{id}/textbook/jobs/{job}", post(decide))
        .route("/projects/{id}/textbook/discussions", post(discuss))
}
