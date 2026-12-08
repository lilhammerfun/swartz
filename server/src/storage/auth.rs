//! Persist stable account identities and hashed application sessions.
use crate::{
    clients::github::Identity,
    models::{Error, Result},
};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Atomically resolve GitHub identity, updating display attributes without changing ownership.
pub async fn upsert(pool: &PgPool, identity: &Identity) -> Result<Uuid> {
    Ok(sqlx::query_scalar("INSERT INTO swartz.users(id,github_user_id,github_login,display_name) VALUES($1,$2,$3,$4) ON CONFLICT(github_user_id) DO UPDATE SET github_login=excluded.github_login,display_name=excluded.display_name RETURNING id")
        .bind(Uuid::new_v4()).bind(identity.id).bind(&identity.login).bind(identity.name.as_deref().unwrap_or(&identity.login)).fetch_one(pool).await?)
}
/// Store only the token digest; a session expires after thirty days.
pub async fn create_session(pool: &PgPool, user: Uuid, hash: &[u8]) -> Result<()> {
    sqlx::query("INSERT INTO swartz.auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')")
        .bind(hash).bind(user).execute(pool).await?;
    Ok(())
}
/// Resolve unexpired credentials, rejecting revoked sessions.
pub async fn resolve(pool: &PgPool, hash: &[u8]) -> Result<Uuid> {
    sqlx::query_scalar(
        "SELECT user_id FROM swartz.auth_sessions WHERE token_hash=$1 AND expires_at>now()",
    )
    .bind(hash)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::Unauthorized)
}
/// Revoke the caller's current session without touching model connections.
pub async fn revoke(pool: &PgPool, hash: &[u8]) -> Result<()> {
    sqlx::query("DELETE FROM swartz.auth_sessions WHERE token_hash=$1")
        .bind(hash)
        .execute(pool)
        .await?;
    Ok(())
}
/// Project the current account without exposing authentication tokens.
pub async fn user(pool: &PgPool, user: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'login',github_login,'displayName',display_name) FROM swartz.users WHERE id=$1").bind(user).fetch_one(pool).await?)
}
