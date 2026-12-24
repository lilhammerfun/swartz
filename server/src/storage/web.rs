//! Store the owner's search source and a separately removable Tavily credential.
use crate::models::{Error, Result, web::WebConnection};
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

/// Public account settings never read key material.
#[derive(sqlx::FromRow, Default)]
pub(crate) struct Settings {
    /// Use the active model provider only when explicitly enabled.
    pub model_search: bool,
    /// Selected DeepSeek model connection, cleared automatically on deletion.
    deepseek_connection_id: Option<Uuid>,
    /// Only active when the user explicitly selects the saved Tavily key.
    tavily_enabled: bool,
    /// Random credential identifier also used to bind authenticated encryption.
    tavily_id: Option<Uuid>,
    /// Empty for short keys, absent when the account has no saved Tavily key.
    pub tavily_key_suffix: Option<String>,
}

impl Settings {
    /// An unselected saved key is never used as a fallback.
    pub fn selected(&self) -> Option<WebConnection> {
        if self.tavily_enabled {
            self.tavily_id.map(WebConnection::Tavily)
        } else {
            self.deepseek_connection_id.map(WebConnection::DeepSeek)
        }
    }
}

/// Use the caller's transaction during admission to avoid acquiring another pool connection.
pub(crate) async fn settings(db: impl PgExecutor<'_>, owner: Uuid) -> Result<Settings> {
    Ok(sqlx::query_as(
        "SELECT w.model_search,c.id AS deepseek_connection_id,w.tavily_enabled,w.tavily_id,w.tavily_key_suffix
        FROM swartz.web_settings w LEFT JOIN swartz.model_connections c
        ON c.id=w.deepseek_connection_id AND c.owner_id=w.owner_id AND c.base_url IS NULL
        WHERE w.owner_id=$1",
    )
    .bind(owner)
    .fetch_optional(db)
    .await?
    .unwrap_or_default())
}

/// Authorize the model connection in the same statement that saves the preference.
pub(crate) async fn select_deepseek(pool: &PgPool, owner: Uuid, id: Uuid) -> Result<()> {
    let saved = sqlx::query(
        "INSERT INTO swartz.web_settings(owner_id,deepseek_connection_id)
        SELECT owner_id,id FROM swartz.model_connections
        WHERE owner_id=$1 AND id=$2 AND provider_id='deepseek' AND base_url IS NULL
        ON CONFLICT(owner_id) DO UPDATE SET deepseek_connection_id=excluded.deepseek_connection_id,
            model_search=false,tavily_enabled=false",
    )
    .bind(owner)
    .bind(id)
    .execute(pool)
    .await?;
    if saved.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

/// Replace the key and selection together so a subsequent turn sees a consistent credential.
pub(crate) async fn save_tavily(
    pool: &PgPool,
    owner: Uuid,
    id: Uuid,
    encrypted: &[u8],
    suffix: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO swartz.web_settings(owner_id,tavily_id,encrypted_tavily_key,tavily_key_suffix,tavily_enabled)
        VALUES($1,$2,$3,$4,true) ON CONFLICT(owner_id) DO UPDATE SET
        model_search=false,deepseek_connection_id=NULL, tavily_id=excluded.tavily_id,
        encrypted_tavily_key=excluded.encrypted_tavily_key,
        tavily_key_suffix=excluded.tavily_key_suffix, tavily_enabled=true")
        .bind(owner).bind(id).bind(encrypted).bind(suffix).execute(pool).await?;
    Ok(())
}

/// Reactivate an existing key without sending the secret through the settings form again.
pub(crate) async fn select_tavily(pool: &PgPool, owner: Uuid) -> Result<()> {
    let saved = sqlx::query(
        "UPDATE swartz.web_settings SET model_search=false,deepseek_connection_id=NULL,
        tavily_enabled=true WHERE owner_id=$1 AND tavily_id IS NOT NULL",
    )
    .bind(owner)
    .execute(pool)
    .await?;
    if saved.rows_affected() == 0 {
        return Err(Error::Invalid("tavily_key_required"));
    }
    Ok(())
}

/// Preserve the encrypted credential until the owner explicitly removes it.
pub(crate) async fn set_model_search(pool: &PgPool, owner: Uuid, enabled: bool) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.web_settings(owner_id,model_search) VALUES($1,$2)
        ON CONFLICT(owner_id) DO UPDATE SET deepseek_connection_id=NULL,
        tavily_enabled=false,model_search=excluded.model_search",
    )
    .bind(owner)
    .bind(enabled)
    .execute(pool)
    .await?;
    Ok(())
}

/// Forget only Tavily, leaving a selected DeepSeek connection intact.
pub(crate) async fn delete_tavily(pool: &PgPool, owner: Uuid) -> Result<()> {
    sqlx::query(
        "UPDATE swartz.web_settings SET tavily_enabled=false, tavily_id=NULL,
        encrypted_tavily_key=NULL, tavily_key_suffix=NULL WHERE owner_id=$1",
    )
    .bind(owner)
    .execute(pool)
    .await?;
    Ok(())
}

/// Require the active credential to match the reference recorded for this turn.
pub(crate) async fn tavily_key(pool: &PgPool, owner: Uuid, id: Uuid) -> Result<Vec<u8>> {
    sqlx::query_scalar(
        "SELECT encrypted_tavily_key FROM swartz.web_settings
        WHERE owner_id=$1 AND tavily_id=$2 AND tavily_enabled",
    )
    .bind(owner)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::Invalid("web_unavailable"))
}
