//! Swartz Web API composition: GitHub identity, BYOK conversations and personal Markdown knowledge.
pub mod clients;
pub mod config;
pub mod controllers;
pub mod models;
pub mod services;
pub mod storage;
pub mod workers;
use axum::{
    Router,
    extract::{Request, State},
    http::{HeaderValue, header},
    middleware,
    response::Response,
    routing::{get, post},
};
use serde_json::json;
use sqlx::PgPool;
use std::sync::Arc;
use tokio::sync::Mutex;

/// Shared process resources; per-run history and user credentials never live in mutable global defaults.
#[derive(Clone)]
pub struct AppState {
    /// Validated runtime configuration and credential encryption key; never log this value.
    pub config: Arc<config::Config>,
    /// Application PostgreSQL connection pool.
    pub pool: PgPool,
    /// Shared HTTP connection pool; each request supplies its own user credentials.
    pub http: reqwest::Client,
    /// Short-lived OAuth attempts bound to the initiating browser.
    pub attempts: Arc<Mutex<services::auth::Attempts>>,
    /// In-flight conversation runs and unsaved results owned by this process.
    pub runs: Arc<workers::conversations::Runs>,
}
/// Build shared resources after migrations; initialization does not invoke any models.
pub fn state(config: config::Config, pool: PgPool) -> anyhow::Result<AppState> {
    Ok(AppState {
        config: Arc::new(config),
        pool,
        http: reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(15))
            .timeout(std::time::Duration::from_secs(300))
            .build()?,
        attempts: Arc::default(),
        runs: Arc::default(),
    })
}
/// Mark all private API responses uncacheable, including authentication failures.
async fn private_response(request: Request, next: middleware::Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
/// Report readiness from PostgreSQL; no model provider call is required to read notes.
async fn ready(State(s): State<AppState>) -> axum::http::StatusCode {
    if sqlx::query("SELECT 1").execute(&s.pool).await.is_ok() {
        axum::http::StatusCode::OK
    } else {
        axum::http::StatusCode::SERVICE_UNAVAILABLE
    }
}
/// Compose normal business entry points; static content is served by the binary after this router.
pub fn router(state: AppState) -> Router {
    use controllers::{auth as a, connections as c, conversations as t, notes as n, projects as p};
    let api = Router::new()
        .route(
            "/health/live",
            get(|| async {
                axum::Json(json!({
                    "status": "ok",
                    "revision": option_env!("SWARTZ_REVISION").unwrap_or("development")
                }))
            }),
        )
        .route("/health/ready", get(ready))
        .route("/auth/github/start", get(a::start))
        .route("/auth/github/callback", get(a::callback))
        .route("/auth/logout", post(a::logout))
        .route("/session", get(a::session))
        .route("/model-providers", get(c::providers))
        .route("/model-connections", get(c::list).post(c::create))
        .route(
            "/model-connections/{id}",
            axum::routing::patch(c::update).delete(c::delete),
        )
        .route("/model-connections/{id}/capabilities", get(c::capabilities))
        .route("/projects", get(p::list).post(p::create))
        .route(
            "/projects/{id}",
            axum::routing::patch(p::update).delete(p::delete),
        )
        .route("/threads", get(t::list).post(t::create))
        .route("/threads/{id}/project", axum::routing::put(t::move_project))
        .route(
            "/threads/{id}",
            get(t::get).patch(t::rename).delete(t::delete),
        )
        .route("/threads/{id}/messages", get(t::messages))
        .route("/threads/{id}/branches", post(t::branch))
        .route("/threads/{id}/related-threads", get(t::related))
        .route("/threads/{id}/runs", post(t::send))
        .route("/threads/{thread}/runs/{id}", get(t::get_run))
        .route("/threads/{thread}/runs/{id}/stop", post(t::stop))
        .route("/threads/{thread}/runs/{id}/retries", post(t::retry))
        .route("/threads/{thread}/runs/{id}/save", post(t::save))
        .route("/threads/{thread}/runs/{id}/events", get(t::events))
        .route("/notes", get(n::list).post(n::create))
        .route("/notes/{id}", get(n::get).put(n::save).delete(n::delete))
        .route("/notes/{id}/open", post(n::open))
        .route("/folders", get(n::folders).post(n::create_folder))
        .route(
            "/folders/{id}",
            axum::routing::patch(n::save_folder).delete(n::delete_folder),
        )
        .layer(axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024))
        .layer(middleware::from_fn(private_response));
    Router::new().nest("/api/v1", api).with_state(state)
}
