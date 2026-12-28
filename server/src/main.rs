//! Start the single-instance Swartz web service or the independent Temporal
//! authoring worker. Only the web service migrates and recovers chat jobs.
use futures::FutureExt;
use sqlx::postgres::PgPoolOptions;
use swartz_server::{config::Config, storage};

/// Share provider initialization while keeping the web executor lock and
/// migration lifecycle independent of authoring worker restarts.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_filename(".env.github.local").ok();
    dotenvy::from_filename(".env.server.local").ok();
    let telemetry = swartz_server::initializers::observability::logging();
    let authoring = std::env::args().nth(1).as_deref() == Some("--authoring-worker");
    let config = if authoring {
        Config::for_authoring()?
    } else {
        Config::from_env()?
    };
    // Both textbook workers use the same optional store for sourced illustrations.
    swartz_server::clients::files::configure()?;
    let pool = PgPoolOptions::new()
        .max_connections(12)
        // Bound the wait for a connection when PostgreSQL is unavailable. This
        // does not limit the duration of a query or a running model response.
        .acquire_timeout(std::time::Duration::from_secs(5))
        .connect(&config.database_url)
        .await?;
    if authoring {
        // The web process owns migrations and recovery for conversation jobs.
        let state = swartz_server::state(config, pool)?;
        swartz_server::workers::catalog::start(&state);
        return tokio::select! {
            result = swartz_server::workers::drafts::run(state.clone(), shutdown()) => result,
            result = swartz_server::authoring_probe(state.clone()) => result,
        };
    }
    storage::migrate(&pool).await?;
    if std::env::args().nth(1).as_deref() == Some("--migrate-files") {
        return swartz_server::services::files::migrate(&pool).await;
    }
    // Hold a database lock for this process: startup recovery is only valid for a single executor.
    let instance = storage::acquire_executor_lock(&pool).await?;
    // Losing ownership must stop every executor, even while HTTP is draining.
    tokio::select! {
        biased;
        result = instance.monitor() => result?,
        result = serve(config, pool, instance.clone()) => result?,
    }
    if let Some(provider) = telemetry {
        // The exporter has its own thread and must not block an async runtime worker.
        let _ = tokio::task::spawn_blocking(move || provider.shutdown()).await;
    }
    Ok(())
}

/// Start the HTTP executor only under the supervision of its database session.
async fn serve(
    config: Config,
    pool: sqlx::PgPool,
    instance: std::sync::Arc<storage::ExecutorLock>,
) -> anyhow::Result<()> {
    swartz_server::initializers::observability::metrics(&pool).await;
    let addr = config.listen_addr.clone();
    let mut state = swartz_server::state(config, pool)?;
    state.executor = Some(instance);
    swartz_server::services::files::start(state.pool.clone());
    swartz_server::workers::catalog::start(&state);
    swartz_server::workers::authoring::start(state.clone()).await?;
    swartz_server::workers::conversations::recover(&state).await?;
    let app = swartz_server::router(state);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr,"Swartz web server listening");
    // A long-lived SSE reader cannot be allowed to block a service restart.
    // Leave time for the batch exporter before the service manager's stop deadline.
    let stop = shutdown().shared();
    let server = std::future::IntoFuture::into_future(
        axum::serve(listener, app).with_graceful_shutdown(stop.clone()),
    );
    tokio::select! {
        result = server => result?,
        _ = async { stop.await; tokio::time::sleep(std::time::Duration::from_secs(8)).await } => {
            tracing::warn!("HTTP shutdown grace period elapsed");
        }
    }
    Ok(())
}

/// Flush exporters on a service manager stop as well as an interactive interrupt.
async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! {
            _ = term.recv() => {},
            _ = tokio::signal::ctrl_c() => {},
        }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
