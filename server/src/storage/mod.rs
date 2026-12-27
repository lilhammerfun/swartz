//! PostgreSQL queries and row projections, isolated from HTTP and provider protocols.
pub(crate) mod account_merge;
pub(crate) mod approvals;
pub mod auth;
pub mod connections;
pub mod conversations;
pub(crate) mod favorites;
pub(crate) mod goals;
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

/// Retain this connection for the server lifetime to serialize startup recovery.
pub async fn acquire_executor_lock(
    pool: &sqlx::PgPool,
) -> anyhow::Result<sqlx::pool::PoolConnection<sqlx::Postgres>> {
    let mut instance = pool.acquire().await?;
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(17422,1)")
        .fetch_one(&mut *instance)
        .await?;
    anyhow::ensure!(
        locked,
        "Another Swartz executor is already using this database"
    );
    Ok(instance)
}

pub mod files;
