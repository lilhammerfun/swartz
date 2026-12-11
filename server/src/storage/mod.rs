//! PostgreSQL queries and row projections, isolated from HTTP and provider protocols.
pub mod auth;
pub mod connections;
pub mod conversations;
pub mod notes;

/// Keep migration bookkeeping in public even when the database role also names a business schema.
/// Runtime SQL always qualifies swartz tables, so this setting is limited to the migration connection.
pub async fn migrate(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    let mut connection = pool.acquire().await?;
    sqlx::query("SET search_path TO public")
        .execute(&mut *connection)
        .await?;
    sqlx::migrate!().run(&mut *connection).await?;
    Ok(())
}

pub mod projects;
