//! Project-scoped note SQL, including live-object predicates and optimistic versions.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const NOTE: &str = "jsonb_build_object('id',id,'title',title,'markdown',markdown,'projectId',project_id,'version',version,'createdAt',created_at,'updatedAt',updated_at,'lastUsedAt',last_used_at)";
/// Model calls share the chat's project notebook boundary.
const CHAT_NOTES: &str = "n.owner_id=$1 AND n.project_id=$2
    AND n.deleted_at IS NULL AND EXISTS (
        SELECT 1 FROM swartz.projects p WHERE p.id=n.project_id AND p.owner_id=n.owner_id
        AND p.deleted_at IS NULL)";

/// Search literal text in the current notebook and limit the rows and text sent to the model.
pub(crate) async fn search_for_chat(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    query: &str,
) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(&format!(
        "SELECT jsonb_build_object('id',id,'title',left(title,240),'preview',left(markdown,240))
         FROM swartz.notes n WHERE {CHAT_NOTES}
         AND (strpos(lower(title),lower($3))>0 OR strpos(lower(markdown),lower($3))>0)
         ORDER BY updated_at DESC,id DESC LIMIT 10"
    ))
    .bind(user)
    .bind(project)
    .bind(query)
    .fetch_all(pool)
    .await?)
}

/// Read a page without touching usage metadata. Postgres counts characters from one;
/// the tool uses zero-based character offsets so a page never splits a UTF-8 sequence.
pub(crate) async fn read_for_chat(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    id: Uuid,
    offset: i32,
    page_size: i32,
) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar(&format!(
        "SELECT jsonb_build_object('id',id,'title',left(title,240),
             'markdown',substr(markdown,$4+1,$5),
             'nextOffset',CASE WHEN length(markdown)>$4+$5 THEN $4+$5 END)
         FROM swartz.notes n WHERE {CHAT_NOTES} AND id=$3"
    ))
    .bind(user)
    .bind(project)
    .bind(id)
    .bind(offset)
    .bind(page_size)
    .fetch_optional(pool)
    .await?)
}

/// Batch the requested live notes under the same project boundary as note_read.
pub(crate) async fn mentioned(
    db: &mut PgConnection,
    user: Uuid,
    project: Uuid,
    ids: &[Uuid],
) -> Result<Vec<(Uuid, String, String)>> {
    Ok(sqlx::query_as(&format!(
        "SELECT n.id, n.title, n.markdown FROM swartz.notes n WHERE {CHAT_NOTES}
         AND n.id=ANY($3)"
    ))
    .bind(user)
    .bind(project)
    .bind(ids)
    .fetch_all(db)
    .await?)
}

/// Load only live documents in this project's notebook for local outline extraction.
pub async fn placement_candidates(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
) -> Result<Vec<(Uuid, String, String)>> {
    Ok(sqlx::query_as(
        "SELECT id, title, markdown FROM swartz.notes
         WHERE owner_id=$1 AND project_id=$2 AND deleted_at IS NULL
         ORDER BY id",
    )
    .bind(user)
    .bind(project)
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
/// Filtering remains scoped to the owner, optional project and literal search text; full bodies load on open.
pub async fn list(pool: &PgPool, user: Uuid, project: Option<Uuid>, q: &str) -> Result<Vec<Value>> {
    let pattern = format!(
        "%{}%",
        q.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'preview',left(markdown,240),'projectId',project_id,'version',version,'updatedAt',updated_at,'lastUsedAt',last_used_at,'lastOpenedAt',last_opened_at) FROM swartz.notes WHERE owner_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR project_id=$2) AND (title ILIKE $3 OR markdown ILIKE $3) ORDER BY updated_at DESC,id DESC")
        .bind(user).bind(project).bind(pattern).fetch_all(pool).await?)
}
/// Persist a newly composed note in the validated destination project.
pub async fn create_note(
    db: &mut PgConnection,
    user: Uuid,
    title: &str,
    markdown: &str,
    project: Uuid,
) -> Result<Value> {
    Ok(sqlx::query_scalar(&format!("INSERT INTO swartz.notes(id,owner_id,title,markdown,project_id,last_used_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()) RETURNING {NOTE}"))
        .bind(Uuid::new_v4()).bind(user).bind(title).bind(markdown).bind(project).fetch_one(db).await?)
}
/// Save content and location with one compare-and-swap version check.
pub async fn save_note(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    markdown: &str,
    project: Uuid,
    version: i64,
) -> Result<Value> {
    let value=sqlx::query_scalar(&format!("UPDATE swartz.notes SET title=$3,markdown=$4,project_id=$5,version=version+1,updated_at=now(),last_used_at=clock_timestamp() WHERE owner_id=$1 AND id=$2 AND version=$6 AND deleted_at IS NULL RETURNING {NOTE}"))
        .bind(user).bind(id).bind(title).bind(markdown).bind(project).bind(version).fetch_optional(&mut *db).await?;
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
