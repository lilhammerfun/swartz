//! User-owned encrypted model connections; public projections never select ciphertext.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Credential row is used only by server execution and is never serialized.
#[derive(sqlx::FromRow)]
pub struct Credential {
    /// Owning account used to bind decryption to the authorized user.
    pub owner_id: Uuid,
    /// Provider identifier from the Rig catalog.
    pub provider_id: String,
    /// Custom API root, absent for direct provider connections.
    pub base_url: Option<String>,
    /// Versioned ciphertext containing the nonce and authentication tag.
    pub encrypted_api_key: Vec<u8>,
}
/// Keep the owner's original default before connections imported from another account.
pub async fn list(pool: &PgPool, user: Uuid) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'providerId',provider_id,'label',label,
        'baseUrl',base_url,'keySuffix',key_suffix,'updatedAt',updated_at,
        'visibleModelIds',visible_model_ids)
        FROM swartz.model_connections WHERE owner_id=$1 ORDER BY coalesce(transferred_at,created_at),created_at,id",
    )
    .bind(user)
    .fetch_all(pool)
    .await?)
}
/// Return only defaults whose connection still belongs to this account.
pub async fn default_model(pool: &PgPool, user: Uuid) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('connectionId',d.connection_id,'modelId',d.model_id)
         FROM swartz.default_chat_models d JOIN swartz.model_connections c
         ON c.id=d.connection_id AND c.owner_id=d.owner_id WHERE d.owner_id=$1",
    )
    .bind(user)
    .fetch_optional(pool)
    .await?)
}

/// Choose an owned connection without requiring custom gateway IDs to be in the catalog.
pub async fn set_default_model(pool: &PgPool, user: Uuid, id: Uuid, model: &str) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO swartz.default_chat_models(owner_id,connection_id,model_id)
         SELECT owner_id,id,$3 FROM swartz.model_connections WHERE owner_id=$1 AND id=$2
         ON CONFLICT(owner_id) DO UPDATE SET connection_id=excluded.connection_id,
         model_id=excluded.model_id RETURNING connection_id",
    )
    .bind(user)
    .bind(id)
    .bind(model)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Read an owned connection. Admission uses its existing transaction so concurrent
/// questions never wait for a second pool slot while holding a thread lock.
pub async fn credential(db: impl sqlx::PgExecutor<'_>, user: Uuid, id: Uuid) -> Result<Credential> {
    sqlx::query_as(
        "SELECT owner_id,provider_id,base_url,encrypted_api_key FROM swartz.model_connections
         WHERE owner_id=$1 AND id=$2",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)
}
/// Insert an encrypted connection; the generated identity binds AEAD associated data.
pub async fn insert(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    provider: &str,
    label: &str,
    base_url: Option<&str>,
    secret: (&[u8], &str),
) -> Result<()> {
    let (sealed, suffix) = secret;
    sqlx::query("INSERT INTO swartz.model_connections(id,owner_id,provider_id,label,encrypted_api_key,key_suffix,base_url)
        VALUES($1,$2,$3,$4,$5,$6,nullif($7,''))")
        .bind(id).bind(user).bind(provider).bind(label).bind(sealed).bind(suffix).bind(base_url).execute(pool).await?;
    Ok(())
}
/// A blank root restores the native endpoint. An omitted root preserves the destination.
pub async fn update(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    label: Option<&str>,
    base_url: Option<&str>,
    sealed: Option<&[u8]>,
    suffix: Option<&str>,
) -> Result<()> {
    let result = sqlx::query(
        "UPDATE swartz.model_connections SET label=coalesce($3,label),
        encrypted_api_key=coalesce($4,encrypted_api_key),key_suffix=coalesce($5,key_suffix),
        base_url=nullif(coalesce($6,base_url),''),updated_at=now() WHERE owner_id=$1 AND id=$2",
    )
    .bind(user)
    .bind(id)
    .bind(label)
    .bind(sealed)
    .bind(suffix)
    .bind(base_url)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}
/// Store a picker preference without reading or rotating the owner's credential.
pub async fn set_visible_models(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    models: Option<&[String]>,
) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "UPDATE swartz.model_connections SET visible_model_ids=$3, updated_at=now()
         WHERE owner_id=$1 AND id=$2 RETURNING id",
    )
    .bind(user)
    .bind(id)
    .bind(models)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Remove the credential without cascading into conversations or notes.
pub async fn delete(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query("DELETE FROM swartz.model_connections WHERE owner_id=$1 AND id=$2")
        .bind(user)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}
