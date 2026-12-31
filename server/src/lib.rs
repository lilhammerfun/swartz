//! Swartz Web API composition: account identities, BYOK conversations and personal Markdown knowledge.
pub mod clients;
pub mod config;
pub use handlers::authoring_probe;
mod handlers;
pub mod initializers;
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
    /// Only the web executor acquires this session before starting recovery.
    pub executor: Option<Arc<storage::ExecutorLock>>,
    /// Optional, expendable cache. PostgreSQL always authorizes the current reader.
    pub(crate) cache: Option<redis::aio::ConnectionManager>,
    /// Shared HTTP connection pool; each request supplies its own user credentials.
    pub http: reqwest::Client,
    /// Credential-free, DNS-filtered HTTPS pool for public articles and their illustrations.
    pub(crate) public_web: reqwest::Client,
    /// Shared Rig snapshot. Clone the cheap catalog handle before crossing an await point.
    pub(crate) catalog: tokio::sync::watch::Sender<rig::catalog::Catalog>,
    /// Credential-free Rig transport options. Each turn supplies the owner's key on a clone.
    pub model_transport: rig::providers::registry::ConnectOptions,
    /// Local identity resolved once for the lifetime of a personal web process.
    /// No application bearer token is issued that could survive a change of mode.
    pub(crate) local_owner: Arc<tokio::sync::OnceCell<uuid::Uuid>>,
    /// Short-lived OAuth attempts bound to the initiating browser.
    pub attempts: Arc<Mutex<services::auth::Attempts>>,
    /// Short-lived requests pairing an unauthenticated desktop with a browser session.
    pub(crate) desktop_logins: Arc<Mutex<services::desktop_login::Requests>>,
    /// Browser-bound login proofs and delivery limits for the single active executor.
    pub codes: Arc<Mutex<services::email::Codes>>,
    /// In-flight conversation runs and unsaved results owned by this process.
    pub runs: Arc<workers::conversations::Runs>,
    /// Wake the editor after a committed job. PostgreSQL owns the queue, not the signal.
    pub editor: Arc<tokio::sync::Notify>,
    /// Open on the first workflow query or command. No Temporal dependency for ordinary chat.
    pub(crate) temporal: Arc<tokio::sync::OnceCell<temporalio_client::Client>>,
}
/// Build shared resources after migrations; initialization does not invoke any models.
pub fn state(config: config::Config, pool: PgPool) -> anyhow::Result<AppState> {
    let timeout = std::time::Duration::from_secs(300);
    let client = || {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(15))
    };
    // A chapter may stream for longer than five minutes. Detect stalled
    // reads here and let Temporal bound the whole authoring activity.
    let models = if config.authoring_worker {
        client().read_timeout(timeout)
    } else {
        client().timeout(timeout)
    };
    // Filter at connection time, including subsequent DNS lookups for saved gateway hosts.
    let models = models
        .dns_resolver(Arc::new(
            reqwest_ssrf_guard::Acl::new().deny_local_network(),
        ))
        .no_proxy()
        .https_only(config.local_model_base_url.is_none())
        .build()?;
    Ok(AppState {
        cache: clients::cache::connect(),
        config: Arc::new(config),
        pool,
        executor: None,
        public_web: clients::images::client()?,
        catalog: tokio::sync::watch::Sender::new(rig::catalog::Catalog::builtin().clone()),
        model_transport: rig::providers::registry::ConnectOptions::new()
            .http(rig::http_client::ReqwestClient::from(models)),
        http: client().timeout(timeout).build()?,
        local_owner: Arc::default(),
        attempts: Arc::default(),
        desktop_logins: Arc::default(),
        codes: Arc::default(),
        runs: Arc::default(),
        editor: Arc::default(),
        temporal: Arc::default(),
    })
}
/// Reserve the API namespace for JSON responses and serve the static application elsewhere.
pub fn router(state: AppState) -> Router {
    let api = Router::new()
        .nest("/v1", handlers::router(&state.config))
        .fallback(|| async { models::Error::NotFound })
        .layer(axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::private_response,
        ))
        .layer(
            axum_prometheus::PrometheusMetricLayerBuilder::new()
                .with_endpoint_label_type(
                    axum_prometheus::EndpointLabel::MatchedPathWithFallbackFn(|_| {
                        "unmatched".into()
                    }),
                )
                .build(),
        );
    let pages = handlers::pages(&state);
    Router::new()
        .nest("/api", api)
        .with_state(state)
        .merge(pages)
}
