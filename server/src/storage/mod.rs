//! PostgreSQL queries and row projections, isolated from HTTP and provider protocols.
pub(crate) mod account_merge;
pub(crate) mod approvals;
pub mod auth;
pub(crate) mod community;
pub mod connections;
pub mod conversations;
pub(crate) mod favorites;
pub(crate) mod goals;
pub(crate) mod inbox;
pub(crate) mod jobs;
pub(crate) mod learning;
pub mod notes;
pub(crate) mod observability;
pub mod projects;
pub(crate) mod reading;
pub(crate) mod search;
pub(crate) mod sessions;
pub(crate) mod study;
pub(crate) mod textbooks;
pub(crate) mod usage;
pub(crate) mod web;

/// Keep migration bookkeeping in public even when the database role also names a business schema.
/// Runtime SQL always qualifies swartz tables, so this setting is limited to the migration connection.
pub async fn migrate(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    let mut connection = pool.acquire().await?;
    sqlx::query("SET search_path TO public")
        .execute(&mut *connection)
        .await?;
    sqlx::migrate!().run(&mut *connection).await?;
    conversations::backfill_ranges(&mut connection).await?;
    Ok(())
}

/// Check connectivity using the same pool as normal business queries.
pub(crate) async fn ready(pool: &sqlx::PgPool) -> bool {
    sqlx::query("SELECT 1").execute(pool).await.is_ok()
}

/// The web executor owns exactly one PostgreSQL session until it stops.
/// A new pool connection cannot attest to the health of this session.
pub struct ExecutorLock {
    /// Serialize readiness probes with the background check on the original connection.
    session: tokio::sync::Mutex<sqlx::pool::PoolConnection<sqlx::Postgres>>,
}

/// Never return a session carrying an advisory lock to the application pool.
pub async fn acquire_executor_lock(
    pool: &sqlx::PgPool,
) -> anyhow::Result<std::sync::Arc<ExecutorLock>> {
    let mut instance = pool.acquire().await?;
    instance.close_on_drop();
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(17422,1)")
        .fetch_one(&mut *instance)
        .await?;
    anyhow::ensure!(
        locked,
        "Another Swartz executor is already using this database"
    );
    Ok(std::sync::Arc::new(ExecutorLock {
        session: tokio::sync::Mutex::new(instance),
    }))
}

impl ExecutorLock {
    /// A session lock lasts until disconnect. This private connection never unlocks or
    /// reconnects. Repeating pg_try_advisory_lock would acquire an additional lock.
    pub(crate) async fn check(&self) -> anyhow::Result<()> {
        use sqlx::Connection;
        tokio::time::timeout(std::time::Duration::from_secs(3), async {
            self.session.lock().await.ping().await
        })
        .await??;
        Ok(())
    }

    /// Fail the process on a lost session, including while recovery is running.
    /// Only a fresh startup may acquire the lock and recover interrupted jobs.
    pub async fn monitor(&self) -> anyhow::Result<()> {
        use anyhow::Context;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            self.check()
                .await
                .context("Lost PostgreSQL executor lock connection")?;
        }
    }
}

pub mod files;
