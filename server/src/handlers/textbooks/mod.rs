//! Authenticated textbook reading, settings, editorial decisions and discussions.
mod drafts;
mod images;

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
    /// Omit working copies, planning data and billing when opening a reading view.
    #[serde(default)]
    reader: bool,
}

/// Read the book and all available navigation for the selected edition.
async fn read(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Query(q): Query<Edition>,
) -> Result<Json<Value>> {
    Ok(Json(
        textbooks::read(
            &s.pool,
            s.cache.as_ref(),
            user,
            project,
            q.version,
            q.reader,
        )
        .await?,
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

/// Account toolbar, including saved drafts. Ownership comes exclusively from the session.
async fn tasks(State(s): State<AppState>, User(user): User) -> Result<Json<Value>> {
    Ok(Json(
        crate::services::jobs::list(&s, user, jobs::View::Account).await?,
    ))
}

/// Project tasks and published library metadata, without any book text.
async fn status(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<Json<Value>> {
    let view = jobs::View::Workspace {
        project,
        drafts: s.config.temporal.is_some(),
    };
    Ok(Json(crate::services::jobs::list(&s, user, view).await?))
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

/// Direct edits target a specific public edition and cannot overwrite a newer publication.
#[derive(Deserialize)]
struct Rename {
    /// Label of the edition visible when the dialog opened.
    edition: String,
    /// New title for the complete textbook.
    title: String,
}

/// A manual title edit is already confirmed by its author and needs no generation job.
async fn rename(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(input): Json<Rename>,
) -> Result<StatusCode> {
    textbooks::rename(&s.pool, user, project, &input.edition, &input.title).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The project determines the private workspace. Public publishing is separate.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .merge(drafts::router())
        .merge(images::router())
        .route("/projects/{id}/textbook", get(read).patch(rename))
        .route("/projects/{id}/textbook/sections", get(sections))
        .route(
            "/projects/{id}/textbook/revisions/{version}/sections/{section}/open",
            post(open_section),
        )
        .route("/background-tasks", get(tasks))
        .route("/projects/{id}/textbook/status", get(status))
        .route(
            "/projects/{id}/textbook/settings",
            get(preferences).put(configure),
        )
        .route("/projects/{id}/textbook/jobs/{job}", post(decide))
        .route("/projects/{id}/textbook/discussions", post(discuss))
}
