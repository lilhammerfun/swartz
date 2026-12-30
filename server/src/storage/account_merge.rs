//! Session-bound merge reviews and ownership transfers. Callers supply the transaction
//! so re-encrypting credentials and moving all relationships commit together.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

const EXPIRED: Error = Error::Conflict("merge_expired");

/// Match the sidebar's main chats and count published books only. Record credential
/// versions privately so replacing a key without changing the count also voids consent.
pub(crate) async fn summary(db: &mut PgConnection, current: Uuid, source: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_object_agg(CASE WHEN u.id=$1 THEN 'current' ELSE 'other' END,
            jsonb_build_object(
                'identities',(SELECT jsonb_agg(jsonb_build_object('provider',provider,'label',label)
                    ORDER BY id) FROM swartz.sign_in_identities WHERE user_id=u.id),
                'communityName',(SELECT name FROM swartz.community_profiles WHERE user_id=u.id),
                'projects',(SELECT count(*) FROM swartz.projects WHERE owner_id=u.id AND deleted_at IS NULL),
                'chats',(SELECT count(*) FROM swartz.threads t
                    LEFT JOIN swartz.textbook_quotes q ON q.thread_id=t.id
                    LEFT JOIN swartz.textbooks b ON b.id=q.book_id AND b.project_id=t.project_id
                    WHERE t.owner_id=u.id AND t.id=t.root_thread_id AND t.deleted_at IS NULL AND b.id IS NULL AND NOT EXISTS(SELECT FROM swartz.note_quotes nq WHERE nq.thread_id=t.id)),
                'notes',(SELECT count(*) FROM swartz.notes WHERE owner_id=u.id AND deleted_at IS NULL),
                'textbooks',(SELECT count(*) FROM swartz.textbooks b
                    JOIN swartz.projects p ON p.id=b.project_id
                    WHERE p.owner_id=u.id AND p.deleted_at IS NULL
                    AND EXISTS (SELECT FROM swartz.textbook_revisions r WHERE r.book_id=b.id)),
                'connections',(SELECT count(*) FROM swartz.model_connections WHERE owner_id=u.id),
                'hasTavily',w.tavily_id IS NOT NULL,
                'credentials',jsonb_build_array(w.tavily_id,
                    (SELECT jsonb_agg(jsonb_build_array(id,extract(epoch FROM updated_at)) ORDER BY id)
                     FROM swartz.model_connections WHERE owner_id=u.id))
            )) FROM swartz.users u LEFT JOIN swartz.web_settings w ON w.owner_id=u.id
            WHERE u.id IN ($1,$2)",
    )
    .bind(current)
    .bind(source)
    .fetch_one(db)
    .await?)
}

/// Replace any earlier review in this session. Expired reviews need no background job.
pub(crate) async fn propose(
    db: &mut PgConnection,
    hash: &[u8],
    current: Uuid,
    source: Uuid,
) -> Result<()> {
    let preview = summary(db, current, source).await?;
    sqlx::query("DELETE FROM swartz.account_merge_requests WHERE expires_at <= now()")
        .execute(&mut *db)
        .await?;
    sqlx::query(
        "INSERT INTO swartz.account_merge_requests(session_hash,source_id,preview) VALUES($1,$2,$3)
         ON CONFLICT(session_hash) DO UPDATE SET id=excluded.id, source_id=excluded.source_id,
         preview=excluded.preview, expires_at=excluded.expires_at",
    )
    .bind(hash)
    .bind(source)
    .bind(preview)
    .execute(db)
    .await?;
    Ok(())
}

/// Only the browser that verified both sign-ins can read the pending review.
/// Exclude the server's private credential versions from both sides.
pub(crate) async fn preview(pool: &PgPool, hash: &[u8]) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT (preview #- '{current,credentials}' #- '{other,credentials}') || jsonb_build_object('id',id)
         FROM swartz.account_merge_requests
         WHERE session_hash=$1 AND expires_at>now()",
    )
    .bind(hash)
    .fetch_optional(pool)
    .await?
    .ok_or(EXPIRED)
}

/// An old tab may dismiss only its own review, never a newer one.
pub(crate) async fn cancel(pool: &PgPool, hash: &[u8], id: Uuid) -> Result<()> {
    sqlx::query("DELETE FROM swartz.account_merge_requests WHERE session_hash=$1 AND id=$2")
        .bind(hash)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Acquire both owners in a stable order before locking sessions, even for reciprocal
/// requests. Foreign keys then prevent new owner-scoped records during the transfer.
pub(crate) async fn lock_owners(
    db: &mut PgConnection,
    hash: &[u8],
    id: Uuid,
) -> Result<(Uuid, Uuid)> {
    let (current, source): (Uuid, Uuid) = sqlx::query_as(
        "SELECT s.user_id,r.source_id FROM swartz.account_merge_requests r
         JOIN swartz.auth_sessions s ON s.token_hash=r.session_hash
         WHERE r.session_hash=$1 AND r.id=$2 AND r.expires_at>now()",
    )
    .bind(hash)
    .bind(id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(EXPIRED)?;
    let owners = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM swartz.users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE",
    )
    .bind(current)
    .bind(source)
    .fetch_all(db)
    .await?;
    if owners.len() != 2 {
        return Err(EXPIRED);
    }
    Ok((current, source))
}

/// Recheck the one-time review after waiting for account locks. Rolling back also
/// restores this review, so a transient storage failure can be retried.
pub(crate) async fn take(db: &mut PgConnection, hash: &[u8], id: Uuid) -> Result<Value> {
    sqlx::query_scalar(
        "DELETE FROM swartz.account_merge_requests
         WHERE session_hash=$1 AND id=$2 AND expires_at>clock_timestamp() RETURNING preview",
    )
    .bind(hash)
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(EXPIRED)
}

/// No other signed-in browser inherits either user's newly accessible data. A
/// previously verified third account must also request a fresh review after this merge.
pub(crate) async fn revoke_others(
    db: &mut PgConnection,
    hash: &[u8],
    current: Uuid,
    source: Uuid,
) -> Result<()> {
    sqlx::query("DELETE FROM swartz.auth_sessions WHERE user_id IN ($1,$2) AND token_hash<>$3")
        .bind(current)
        .bind(source)
        .bind(hash)
        .execute(&mut *db)
        .await?;
    sqlx::query("DELETE FROM swartz.account_merge_requests WHERE source_id IN ($1,$2)")
        .bind(current)
        .bind(source)
        .execute(db)
        .await?;
    Ok(())
}

/// Freeze access and billing choices while reviewing them. Lock the source's
/// project and chat rows before checking for work admitted under the old owner.
pub(crate) async fn lock_data(db: &mut PgConnection, current: Uuid, source: Uuid) -> Result<()> {
    for sql in [
        "SELECT FROM swartz.sign_in_identities WHERE user_id IN ($1,$2) FOR UPDATE",
        "SELECT FROM swartz.model_connections WHERE owner_id IN ($1,$2) FOR UPDATE",
        "SELECT FROM swartz.web_settings WHERE owner_id IN ($1,$2) FOR UPDATE",
        "SELECT FROM swartz.projects WHERE owner_id IN ($1,$2) ORDER BY id FOR UPDATE",
        "SELECT FROM swartz.threads WHERE owner_id IN ($1,$2) ORDER BY id FOR UPDATE",
        "SELECT FROM swartz.notes WHERE owner_id IN ($1,$2) FOR UPDATE",
        "SELECT FROM swartz.community_profiles WHERE user_id IN ($1,$2) ORDER BY id FOR UPDATE",
    ] {
        sqlx::query(sql)
            .bind(current)
            .bind(source)
            .execute(&mut *db)
            .await?;
    }
    let busy: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT FROM swartz.runs r JOIN swartz.threads t ON r.thread_id=t.id
            WHERE t.owner_id=$1 AND r.status IN ('running','cancelling'))
         OR EXISTS(SELECT FROM swartz.textbook_jobs j JOIN swartz.textbooks b ON j.book_id=b.id
            JOIN swartz.projects p ON b.project_id=p.id
            WHERE p.owner_id=$1 AND p.deleted_at IS NULL AND j.status IN ('queued','writing'))",
    )
    .bind(source)
    .fetch_one(db)
    .await?;
    if busy {
        return Err(Error::Conflict("merge_busy"));
    }
    Ok(())
}

/// Read source ciphertext only inside the locked transfer. Unselected Tavily keys
/// move too, unless the retained account already occupies its single key slot.
pub(crate) async fn secrets(
    db: &mut PgConnection,
    current: Uuid,
    source: Uuid,
) -> Result<Vec<Secret>> {
    Ok(sqlx::query_as(
        "(SELECT id,encrypted_api_key AS ciphertext,false AS tavily FROM swartz.model_connections
         WHERE owner_id=$2 ORDER BY coalesce(transferred_at,created_at),created_at,id)
         UNION ALL
         SELECT tavily_id,encrypted_tavily_key,true FROM swartz.web_settings
         WHERE owner_id=$2 AND tavily_id IS NOT NULL
         AND NOT EXISTS(SELECT FROM swartz.web_settings WHERE owner_id=$1 AND tavily_id IS NOT NULL)",
    ).bind(current).bind(source).fetch_all(db).await?)
}

/// Internal credential projection. Neither the preview nor logs include this row.
#[derive(sqlx::FromRow)]
pub(crate) struct Secret {
    /// Stable connection or search key ID used as authenticated data.
    pub id: Uuid,
    /// Ciphertext bound to the source user and key ID.
    pub ciphertext: Vec<u8>,
    /// Selects the account's single web-search slot instead of a model connection.
    tavily: bool,
}

/// Keep the retained account's search selection, including an explicit opt-out.
/// Moving a key must never silently start sending requests to a different provider.
pub(crate) async fn transfer_secret(
    db: &mut PgConnection,
    current: Uuid,
    source: Uuid,
    secret: &Secret,
    sealed: &[u8],
) -> Result<()> {
    let sql = if secret.tavily {
        "WITH moved AS (DELETE FROM swartz.web_settings WHERE owner_id=$2 AND tavily_id=$3
                         RETURNING tavily_id,tavily_key_suffix)
         INSERT INTO swartz.web_settings AS w(owner_id,tavily_id,encrypted_tavily_key,tavily_key_suffix)
         SELECT $1,tavily_id,$4,tavily_key_suffix FROM moved
         ON CONFLICT(owner_id) DO UPDATE SET tavily_id=excluded.tavily_id,
         encrypted_tavily_key=excluded.encrypted_tavily_key,tavily_key_suffix=excluded.tavily_key_suffix
         WHERE w.tavily_id IS NULL"
    } else {
        "UPDATE swartz.model_connections SET owner_id=$1,encrypted_api_key=$4,transferred_at=clock_timestamp()
         WHERE owner_id=$2 AND id=$3"
    };
    let updated = sqlx::query(sql)
        .bind(current)
        .bind(source)
        .bind(secret.id)
        .bind(sealed)
        .execute(db)
        .await?;
    if updated.rows_affected() != 1 {
        return Err(Error::Conflict("merge_changed"));
    }
    Ok(())
}

/// Update every member of the composite project and thread foreign keys in one
/// statement. Notes, forks and tombstones keep their original IDs and timestamps.
/// Messages, learning progress, textbook history and assets follow those IDs.
pub(crate) async fn transfer(db: &mut PgConnection, current: Uuid, source: Uuid) -> Result<()> {
    super::community::transfer(db, current, source).await?;
    sqlx::query(
        "WITH moved AS (DELETE FROM swartz.inbox_reads WHERE user_id=$2 RETURNING item_id,read_at)
         INSERT INTO swartz.inbox_reads(user_id,item_id,read_at)
         SELECT $1,item_id,read_at FROM moved ON CONFLICT DO NOTHING",
    )
    .bind(current)
    .bind(source)
    .execute(&mut *db)
    .await?;
    sqlx::query(
        "WITH usage_rows AS (UPDATE swartz.model_usage SET owner_id=$1 WHERE owner_id=$2),
              projects AS (UPDATE swartz.projects SET owner_id=$1 WHERE owner_id=$2),
              threads AS (UPDATE swartz.threads SET owner_id=$1 WHERE owner_id=$2),
              files AS (UPDATE swartz.files SET owner_id=$1 WHERE owner_id=$2),
              notes AS (UPDATE swartz.notes SET owner_id=$1 WHERE owner_id=$2),
              folders AS (UPDATE swartz.legacy_folders SET owner_id=$1 WHERE owner_id=$2)
         UPDATE swartz.approval_decisions SET user_id=$1 WHERE user_id=$2",
    )
    .bind(current)
    .bind(source)
    .execute(&mut *db)
    .await?;
    // Identity IDs encode link order. Append transferred logins after the retained
    // profile even when the source registered first. Provider subjects never change.
    sqlx::query(
        "WITH moved AS (DELETE FROM swartz.sign_in_identities WHERE user_id=$2 RETURNING *)
         INSERT INTO swartz.sign_in_identities(user_id,provider,subject,label,avatar_url)
         SELECT $1,provider,subject,label,avatar_url FROM moved ORDER BY id",
    )
    .bind(current)
    .bind(source)
    .execute(&mut *db)
    .await?;
    sqlx::query("DELETE FROM swartz.users WHERE id=$1")
        .bind(source)
        .execute(db)
        .await?;
    Ok(())
}
