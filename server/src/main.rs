//! Start the single-instance Swartz web service and serve Next.js static output on the same origin.
use futures::FutureExt;
use sqlx::postgres::PgPoolOptions;
use swartz_server::{config::Config, storage};

/// Read local configuration, apply migrations and recover durable runs before accepting work.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_filename(".env.github.local").ok();
    dotenvy::from_filename(".env.server.local").ok();
    let telemetry = swartz_server::initializers::observability::logging();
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
    swartz_server::initializers::observability::metrics(&pool).await;
    let addr = config.listen_addr.clone();
    let state = swartz_server::state(config, pool)?;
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
    drop(instance);
    if let Some(provider) = telemetry {
        // The exporter has its own thread and must not block an async runtime worker.
        let _ = tokio::task::spawn_blocking(move || provider.shutdown()).await;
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
