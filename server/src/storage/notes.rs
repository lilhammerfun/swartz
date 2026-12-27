//! Account-owned note SQL, including live-object predicates and optimistic versions.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const NOTE: &str = "jsonb_build_object('id',id,'title',title,'markdown',markdown,'version',version,'createdAt',created_at,'updatedAt',updated_at,'lastUsedAt',last_used_at)";

/// Resolve only the saved notes the learner explicitly referenced.
pub(crate) async fn mentioned(
    db: &mut PgConnection,
    user: Uuid,
    ids: &[Uuid],
) -> Result<Vec<(Uuid, String, String)>> {
    Ok(sqlx::query_as(
        "SELECT n.id, n.title, n.markdown FROM swartz.notes n WHERE n.owner_id=$1 AND n.deleted_at IS NULL AND n.id=ANY($2)"
    )
    .bind(user)
    .bind(ids)
    .fetch_all(db)
    .await?)
}

/// Load only live documents in the account on explicit suggestion requests for local outline extraction.
pub async fn placement_candidates(
    pool: &PgPool,
    user: Uuid,
) -> Result<Vec<(Uuid, String, String)>> {
    Ok(sqlx::query_as(
        "SELECT id, title, markdown FROM swartz.notes
         WHERE owner_id=$1 AND deleted_at IS NULL
         ORDER BY id",
    )
    .bind(user)
    .fetch_all(pool)
    .await?)
}
/// Read one live note; deleted notes cannot be resurrected by autosave.
pub async fn note(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(&format!(
        "SELECT {NOTE} FROM swartz.notes WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL"
    ))
    .bind(user)
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)
}
/// Touch only usage metadata, scoped to the authenticated owner's live note.
/// A passive GET or list must never count as opening; concurrent editors keep their versions.
pub async fn open(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(&format!(
        "UPDATE swartz.notes SET last_used_at=statement_timestamp(),last_opened_at=statement_timestamp() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING {NOTE}"
    ))
    .bind(user)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}
/// Return note summaries with at most 240 source characters for library previews.
/// Filtering remains scoped to the owner and literal search text; full bodies load on open.
pub async fn list(pool: &PgPool, user: Uuid, q: &str) -> Result<Vec<Value>> {
    let pattern = format!(
        "%{}%",
        q.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'preview',left(markdown,240),'version',version,'updatedAt',updated_at,'lastUsedAt',last_used_at,'lastOpenedAt',last_opened_at) FROM swartz.notes WHERE owner_id=$1 AND deleted_at IS NULL AND (title ILIKE $2 OR markdown ILIKE $2) ORDER BY updated_at DESC,id DESC")
        .bind(user).bind(pattern).fetch_all(pool).await?)
}
/// Persist a newly composed note in the authenticated account.
pub async fn create_note(
    db: &mut PgConnection,
    user: Uuid,
    title: &str,
    markdown: &str,
) -> Result<Value> {
    Ok(sqlx::query_scalar(&format!("INSERT INTO swartz.notes(id,owner_id,title,markdown,last_used_at) VALUES($1,$2,$3,$4,clock_timestamp()) RETURNING {NOTE}"))
        .bind(Uuid::new_v4()).bind(user).bind(title).bind(markdown).fetch_one(db).await?)
}
/// Save content with one compare-and-swap version check.
pub async fn save_note(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    markdown: &str,
    version: i64,
) -> Result<Value> {
    let value=sqlx::query_scalar(&format!("UPDATE swartz.notes SET title=$3,markdown=$4,version=version+1,updated_at=now(),last_used_at=clock_timestamp() WHERE owner_id=$1 AND id=$2 AND version=$5 AND deleted_at IS NULL RETURNING {NOTE}"))
        .bind(user).bind(id).bind(title).bind(markdown).bind(version).fetch_optional(&mut *db).await?;
    match value {
        Some(value) => Ok(value),
        None => Err(Error::VersionConflict(note(db, user, id).await?)),
    }
}
/// Soft-delete a note only if the displayed revision is still current.
pub async fn delete_note(db: &mut PgConnection, user: Uuid, id: Uuid, version: i64) -> Result<()> {
    let result=sqlx::query("UPDATE swartz.notes SET deleted_at=now(),version=version+1,updated_at=now() WHERE owner_id=$1 AND id=$2 AND version=$3 AND deleted_at IS NULL").bind(user).bind(id).bind(version).execute(&mut *db).await?;
    if result.rows_affected() == 0 {
        return Err(Error::VersionConflict(note(db, user, id).await?));
    }
    Ok(())
}
