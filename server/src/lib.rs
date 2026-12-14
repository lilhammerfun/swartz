//! Swartz Web API composition: account identities, BYOK conversations and personal Markdown knowledge.
pub mod clients;
pub mod config;
mod controllers;
mod handlers;
mod middleware;
pub mod models;
pub mod services;
pub mod storage;
pub mod workers;
use axum::Router;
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
    /// Credential-free Rig transport options. Each turn supplies the owner's key on a clone.
    pub model_transport: rig::providers::registry::ConnectOptions,
    /// Short-lived OAuth attempts bound to the initiating browser.
    pub attempts: Arc<Mutex<services::auth::Attempts>>,
    /// Browser-bound login proofs and delivery limits for the single active executor.
    pub codes: Arc<Mutex<services::email::Codes>>,
    /// In-flight conversation runs and unsaved results owned by this process.
    pub runs: Arc<workers::conversations::Runs>,
}
/// Build shared resources after migrations; initialization does not invoke any models.
pub fn state(config: config::Config, pool: PgPool) -> anyhow::Result<AppState> {
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(300))
        .build()?;
    Ok(AppState {
        config: Arc::new(config),
        pool,
        model_transport: rig::providers::registry::ConnectOptions::new()
            .http(rig::http_client::ReqwestClient::from(http.clone())),
        http,
        attempts: Arc::default(),
        codes: Arc::default(),
        runs: Arc::default(),
    })
}
/// Compose normal business entry points; static content is served by the binary after this router.
pub fn router(state: AppState) -> Router {
    let api = handlers::router()
        .merge(controllers::web::router())
        .merge(controllers::auth::router())
        .layer(axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::private_response,
        ));
    Router::new().nest("/api/v1", api).with_state(state)
}
