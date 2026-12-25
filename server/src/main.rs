//! Start the single-instance Swartz web service and serve Next.js static output on the same origin.
use sqlx::postgres::PgPoolOptions;
use swartz_server::{config::Config, storage};

/// Read local configuration, apply migrations and recover durable runs before accepting work.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_filename(".env.github.local").ok();
    dotenvy::from_filename(".env.server.local").ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "swartz_server=info,tower_http=info".into()),
        )
        .init();
    let config = Config::from_env()?;
    swartz_server::clients::files::configure()?;
    let pool = PgPoolOptions::new()
        .max_connections(12)
        // Bound the wait for a connection when PostgreSQL is unavailable. This
        // does not limit the duration of a query or a running model response.
        .acquire_timeout(std::time::Duration::from_secs(5))
        .connect(&config.database_url)
        .await?;
    storage::migrate(&pool).await?;
    if std::env::args().nth(1).as_deref() == Some("--migrate-files") {
        return swartz_server::services::files::migrate(&pool).await;
    }
    // Hold a database lock for this process: startup recovery is only valid for a single executor.
    let instance = storage::acquire_executor_lock(&pool).await?;
    let addr = config.listen_addr.clone();
    let state = swartz_server::state(config, pool)?;
    swartz_server::services::files::start(state.pool.clone());
    swartz_server::workers::catalog::start(&state);
    swartz_server::workers::authoring::start(state.clone()).await?;
    swartz_server::workers::conversations::recover(&state).await?;
    let app = swartz_server::router(state);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr,"Swartz web server listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            tokio::signal::ctrl_c().await.ok();
        })
        .await?;
    drop(instance);
    Ok(())
}
