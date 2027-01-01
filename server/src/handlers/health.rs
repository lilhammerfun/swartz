//! Separate web liveness, executor ownership and the worker's private readiness probe.
use crate::{AppState, storage};
use axum::{Json, extract::State, http::StatusCode};
use serde_json::{Value, json};

/// Report the deployed version alongside the exact build revision. A maintenance
/// deployment can advance the revision while keeping the previous server version.
async fn live() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "revision": option_env!("SWARTZ_REVISION").unwrap_or("development"),
        "version": std::env::var("SWARTZ_VERSION").unwrap_or_else(|_| "development".into())
    }))
}

/// A reconnected pool alone cannot prove that startup recovery is still exclusive.
async fn ready(State(s): State<AppState>) -> StatusCode {
    if let Some(lock) = &s.executor
        && storage::ready(&s.pool).await
        && lock.check().await.is_ok()
    {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

/// Expose probes under the same version prefix as other API operations.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/health/live", axum::routing::get(live))
        .route("/health/ready", axum::routing::get(ready))
}

/// Check the worker's own dependencies without dispatching a workflow or calling a model.
async fn authoring_ready(State(state): State<AppState>) -> Result<Json<Value>, StatusCode> {
    let check = async {
        storage::ready(&state.pool).await
            && matches!(crate::clients::temporal::polling(&state).await, Ok(true))
    };
    if matches!(
        tokio::time::timeout(std::time::Duration::from_secs(3), check).await,
        Ok(true)
    ) {
        Ok(live().await)
    } else {
        Err(StatusCode::SERVICE_UNAVAILABLE)
    }
}

/// Expose the worker revision and readiness on loopback only, separate from the web API.
pub async fn authoring_probe(state: AppState) -> anyhow::Result<()> {
    let port = crate::config::authoring_health_port()?;
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await?;
    let router = axum::Router::new()
        .route("/health/ready", axum::routing::get(authoring_ready))
        .with_state(state);
    axum::serve(listener, router).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    //! Exercise executor replacement on a disposable PostgreSQL database.
    use super::*;

    /// A new executor must not make an old process ready after its session disappears.
    #[sqlx::test]
    #[ignore = "requires an isolated PostgreSQL test database"]
    async fn lost_executor_session(pool: sqlx::PgPool) {
        let mut app = crate::state(
            crate::config::Config::test("http://127.0.0.1"),
            pool.clone(),
        )
        .unwrap();
        let lock = storage::acquire_executor_lock(&pool).await.unwrap();
        app.executor = Some(lock.clone());
        assert_eq!(ready(State(app.clone())).await, StatusCode::OK);
        assert!(storage::acquire_executor_lock(&pool).await.is_err());
        let terminated: bool = sqlx::query_scalar(
            "SELECT pg_terminate_backend(pid, 2000) FROM pg_locks
             WHERE locktype = 'advisory' AND classid = 17422 AND objid = 1 AND objsubid = 2
             AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
             AND granted",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(terminated);
        let replacement = storage::acquire_executor_lock(&pool).await.unwrap();
        assert!(storage::ready(&pool).await);
        assert_eq!(ready(State(app)).await, StatusCode::SERVICE_UNAVAILABLE);
        assert!(
            tokio::time::timeout(std::time::Duration::from_secs(5), lock.monitor())
                .await
                .unwrap()
                .is_err()
        );
        replacement.check().await.unwrap();
    }
}
