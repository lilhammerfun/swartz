//! Folder and note SQL, including live-object predicates and optimistic versions.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const NOTE: &str = "jsonb_build_object('id',id,'title',title,'markdown',markdown,'folderId',folder_id,'version',version,'createdAt',created_at,'updatedAt',updated_at,'lastUsedAt',last_used_at)";
const FOLDER: &str = "jsonb_build_object('id',id,'title',title,'parentId',parent_id,'version',version,'updatedAt',updated_at)";
/// Serialize structural changes for one user's directory without blocking model calls.
pub async fn lock_owner(db: &mut PgConnection, user: Uuid) -> Result<()> {
    sqlx::query("SELECT id FROM swartz.users WHERE id=$1 FOR UPDATE")
        .bind(user)
        .fetch_one(db)
        .await?;
    Ok(())
}
/// Validate a live destination and prevent moving a folder into itself or a descendant.
pub async fn destination(
    db: &mut PgConnection,
    user: Uuid,
    parent: Option<Uuid>,
    moving: Option<Uuid>,
) -> Result<()> {
    if let Some(parent) = parent {
        let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM swartz.folders WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL)").bind(parent).bind(user).fetch_one(&mut *db).await?;
        if !exists {
            return Err(Error::NotFound);
        }
        if let Some(moving) = moving {
            let cycle:bool=sqlx::query_scalar("WITH RECURSIVE ancestors AS (SELECT id,parent_id FROM swartz.folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id FROM swartz.folders f JOIN ancestors a ON f.id=a.parent_id) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=$2)").bind(parent).bind(moving).fetch_one(db).await?;
            if cycle {
                return Err(Error::Invalid("invalid_parent"));
            }
        }
    }
    Ok(())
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
        "UPDATE swartz.notes SET last_used_at=clock_timestamp() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING {NOTE}"
    ))
    .bind(user)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}
/// Return note summaries with at most 240 source characters for library previews.
/// Filtering remains scoped to the owner, folder and literal search text; full bodies load on open.
pub async fn list(
    pool: &PgPool,
    user: Uuid,
    folder: Option<Uuid>,
    root: bool,
    q: &str,
) -> Result<Vec<Value>> {
    let pattern = format!(
        "%{}%",
        q.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'preview',left(markdown,240),'folderId',folder_id,'version',version,'updatedAt',updated_at,'lastUsedAt',last_used_at) FROM swartz.notes WHERE owner_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR folder_id=$2) AND (NOT $3 OR folder_id IS NULL) AND (title ILIKE $4 OR markdown ILIKE $4) ORDER BY updated_at DESC,id DESC")
        .bind(user).bind(folder).bind(root).bind(pattern).fetch_all(pool).await?)
}
/// Return the live folder tree as flat nodes; the browser controls expansion only.
pub async fn folders(pool: &PgPool, user: Uuid) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(&format!("SELECT {FOLDER} FROM swartz.folders WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY title,id")).bind(user).fetch_all(pool).await?)
}
/// Persist a newly composed note in the validated destination.
pub async fn create_note(
    db: &mut PgConnection,
    user: Uuid,
    title: &str,
    markdown: &str,
    folder: Option<Uuid>,
) -> Result<Value> {
    Ok(sqlx::query_scalar(&format!("INSERT INTO swartz.notes(id,owner_id,title,markdown,folder_id,last_used_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()) RETURNING {NOTE}"))
        .bind(Uuid::new_v4()).bind(user).bind(title).bind(markdown).bind(folder).fetch_one(db).await?)
}
/// Save content and location with one compare-and-swap version check.
pub async fn save_note(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    markdown: &str,
    folder: Option<Uuid>,
    version: i64,
) -> Result<Value> {
    let value=sqlx::query_scalar(&format!("UPDATE swartz.notes SET title=$3,markdown=$4,folder_id=$5,version=version+1,updated_at=now(),last_used_at=clock_timestamp() WHERE owner_id=$1 AND id=$2 AND version=$6 AND deleted_at IS NULL RETURNING {NOTE}"))
        .bind(user).bind(id).bind(title).bind(markdown).bind(folder).bind(version).fetch_optional(&mut *db).await?;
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
/// Create or move/rename a folder after structural validation in the owning transaction.
pub async fn save_folder(
    db: &mut PgConnection,
    user: Uuid,
    id: Option<Uuid>,
    title: &str,
    parent: Option<Uuid>,
    version: Option<i64>,
) -> Result<Value> {
    if let Some(id) = id {
        let value=sqlx::query_scalar(&format!("UPDATE swartz.folders SET title=$3,parent_id=$4,version=version+1,updated_at=now() WHERE owner_id=$1 AND id=$2 AND version=$5 AND deleted_at IS NULL RETURNING {FOLDER}"))
            .bind(user).bind(id).bind(title).bind(parent).bind(version).fetch_optional(&mut *db).await?;
        match value {
            Some(v) => Ok(v),
            None => {
                let current=sqlx::query_scalar(&format!("SELECT {FOLDER} FROM swartz.folders WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL")).bind(user).bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
                Err(Error::VersionConflict(current))
            }
        }
    } else {
        Ok(sqlx::query_scalar(&format!("INSERT INTO swartz.folders(id,owner_id,title,parent_id) VALUES($1,$2,$3,$4) RETURNING {FOLDER}"))
            .bind(Uuid::new_v4()).bind(user).bind(title).bind(parent).fetch_one(db).await?)
    }
}
/// Refuse nonempty folders and mark an empty folder deleted without erasing historical references.
pub async fn delete_folder(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    version: i64,
) -> Result<()> {
    let current: i64 = sqlx::query_scalar(
        "SELECT version FROM swartz.folders WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::NotFound)?;
    if current != version {
        return Err(Error::Conflict("version_conflict"));
    }
    let nonempty:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM swartz.notes WHERE folder_id=$1 AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM swartz.folders WHERE parent_id=$1 AND deleted_at IS NULL)").bind(id).fetch_one(&mut *db).await?;
    if nonempty {
        return Err(Error::Conflict("folder_not_empty"));
    }
    sqlx::query(
        "UPDATE swartz.folders SET deleted_at=now(),version=version+1,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .execute(db)
    .await?;
    Ok(())
}
