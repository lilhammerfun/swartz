//! Authenticated private textbook routes. Readers can decide a restructuring,
//! reverse one revision and start discussions, but cannot submit replacement prose.
use crate::{
    AppState,
    middleware::User,
    models::{
        Result,
        textbook::{Selection, Settings},
    },
    services::authoring,
    storage::textbooks,
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Opening history never switches the current manuscript.
#[derive(Deserialize)]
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

/// A lightweight progress view for chat and the reader, without any book text.
async fn status(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(textbooks::status(&s.pool, user, project).await?))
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

/// Reverse an edit against the head visible when the reader confirmed.
async fn undo(
    State(s): State<AppState>,
    User(user): User,
    Path((project, version)): Path<(Uuid, i64)>,
    Json(head): Json<i64>,
) -> Result<StatusCode> {
    textbooks::undo(&s.pool, user, project, version, head).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Return the same thread projection used by ordinary chat navigation.
async fn discuss(
    State(s): State<AppState>,
    User(user): User,
    Path(project): Path<Uuid>,
    Json(selection): Json<Selection>,
) -> Result<(StatusCode, Json<Value>)> {
    let id = textbooks::discuss(&s.pool, user, project, selection).await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}

/// The project determines the private workspace. Public publishing is separate.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects/{id}/textbook", get(read))
        .route("/projects/{id}/textbook/status", get(status))
        .route("/projects/{id}/textbook/settings", put(configure))
        .route("/projects/{id}/textbook/systematize", post(systematize))
        .route("/projects/{id}/textbook/jobs/{job}", post(decide))
        .route(
            "/projects/{id}/textbook/revisions/{version}/undo",
            post(undo),
        )
        .route("/projects/{id}/textbook/discussions", post(discuss))
}
