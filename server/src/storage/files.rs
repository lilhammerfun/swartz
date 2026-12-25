//! File metadata, ownership checks and reference lifetimes live in PostgreSQL.
use crate::models::{Error, Result, files::File};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Reserve an unreachable object before upload so interrupted writes can be collected.
pub(crate) async fn reserve(pool: &PgPool, user: Uuid, f: &File, hash: &str) -> Result<()> {
    sqlx::query("INSERT INTO swartz.files(id,owner_id,filename,mime,size,checksum) VALUES($1,$2,$3,$4,$5,$6)")
    .bind(f.id).bind(user).bind(&f.name).bind(&f.mime).bind(f.size).bind(hash).execute(pool).await?;
    Ok(())
}
/// Publish only after a successful PUT.
pub(crate) async fn publish(pool: &PgPool, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.files SET ready=true WHERE id=$1")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}
/// Resolve only the requesting owner's live files, in caller order.
pub(crate) async fn owned(db: &mut PgConnection, user: Uuid, ids: &[Uuid]) -> Result<Vec<File>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let files=sqlx::query_as::<_,File>("SELECT id,filename AS name,mime,size FROM swartz.files
    WHERE owner_id=$1 AND id=ANY($2) AND ready AND deleted_at IS NULL ORDER BY array_position($2,id)")
    .bind(user).bind(ids).fetch_all(db).await?;
    if files.len() != ids.len() {
        return Err(Error::NotFound);
    }
    Ok(files)
}
/// Synchronize only changed references within the optimistic note write.
pub(crate) async fn note(
    db: &mut PgConnection,
    user: Uuid,
    note: Uuid,
    ids: &[Uuid],
) -> Result<()> {
    if owned(db, user, ids)
        .await?
        .iter()
        .any(|f| !f.mime.starts_with("image/"))
    {
        return Err(Error::Invalid("invalid_attachment"));
    }
    sqlx::query("DELETE FROM swartz.note_files WHERE note_id=$1 AND NOT(file_id=ANY($2))")
        .bind(note)
        .bind(ids)
        .execute(&mut *db)
        .await?;
    sqlx::query(
        "INSERT INTO swartz.note_files SELECT $1,unnest($2::uuid[]) ON CONFLICT DO NOTHING",
    )
    .bind(note)
    .bind(ids)
    .execute(db)
    .await?;
    Ok(())
}
/// An edit creates a new immutable user turn; a retry keeps the same row.
pub(crate) async fn message(db: &mut PgConnection, message: Uuid, files: &[File]) -> Result<()> {
    if !files.is_empty() {
        let ids = files.iter().map(|f| f.id).collect::<Vec<_>>();
        sqlx::query("INSERT INTO swartz.message_files SELECT $1,unnest($2::uuid[])")
            .bind(message)
            .bind(ids)
            .execute(db)
            .await?;
    }
    Ok(())
}
/// The row lock and the reference triggers serialize adoption against soft deletion.
/// Keep references belonging to recoverable objects, including earlier revisions.
pub(crate) async fn expired(pool: &PgPool) -> Result<Vec<Uuid>> {
    let mut tx = pool.begin().await?;
    let ids:Vec<Uuid>=sqlx::query_scalar("SELECT id FROM swartz.files WHERE purged_at IS NULL AND
        unreferenced_at < now()-interval '24 hours' ORDER BY unreferenced_at LIMIT 100 FOR UPDATE SKIP LOCKED")
        .fetch_all(&mut *tx).await?;
    let expired = sqlx::query_scalar(
        "UPDATE swartz.files f SET deleted_at=coalesce(deleted_at,now())
        WHERE id=ANY($1) AND NOT EXISTS(SELECT FROM swartz.note_files WHERE file_id=f.id)
        AND NOT EXISTS(SELECT FROM swartz.message_files WHERE file_id=f.id)
        AND NOT EXISTS(SELECT FROM swartz.textbook_images WHERE file_id=f.id)
        AND NOT EXISTS(SELECT FROM swartz.session_objects WHERE file_id=f.id) RETURNING id",
    )
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE swartz.files SET unreferenced_at=NULL WHERE id=ANY($1) AND deleted_at IS NULL",
    )
    .bind(ids)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(expired)
}
/// A failed delete remains eligible for the next collection pass.
pub(crate) async fn purged(pool: &PgPool, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.files SET purged_at=now() WHERE id=$1 AND deleted_at IS NOT NULL")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}
/// Locate existing embedded images without touching personal access timestamps.
pub(crate) async fn legacy_notes(pool: &PgPool) -> Result<Vec<(Uuid, Uuid, i64, String)>> {
    Ok(sqlx::query_as("SELECT id,owner_id,version,markdown FROM swartz.notes WHERE markdown LIKE '%data:image/%' AND deleted_at IS NULL").fetch_all(pool).await?)
}
/// Preserve the note's sort order. Increment the version because Markdown byte offsets change.
pub(crate) async fn replace_note(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    version: i64,
    markdown: &str,
    ids: &[Uuid],
) -> Result<()> {
    let mut tx = pool.begin().await?;
    let n=sqlx::query("UPDATE swartz.notes SET markdown=$4,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$3 AND deleted_at IS NULL")
        .bind(id).bind(user).bind(version).bind(markdown).execute(&mut *tx).await?;
    if n.rows_affected() != 1 {
        return Err(Error::Conflict("note_changed"));
    }
    note(&mut tx, user, id, ids).await?;
    tx.commit().await?;
    Ok(())
}
/// Batch legacy book images and newly committed Rig files. Native logs stay in PostgreSQL.
pub(crate) async fn originals(pool: &PgPool) -> Result<Vec<(Uuid, Uuid, String, String, Vec<u8>)>> {
    Ok(sqlx::query_as("SELECT i.id,p.owner_id,''::text,i.mime,i.data FROM swartz.textbook_images i
       JOIN swartz.textbooks b ON b.id=i.book_id JOIN swartz.projects p ON p.id=b.project_id WHERE i.data IS NOT NULL
       UNION ALL SELECT o.thread_id,t.owner_id,o.name,'application/octet-stream',o.bytes
       FROM swartz.session_objects o JOIN swartz.threads t ON t.id=o.thread_id
       WHERE NOT o.is_log AND o.bytes IS NOT NULL LIMIT 10").fetch_all(pool).await?)
}
/// If a session was changed during upload, leave the newer bytes for the next pass.
pub(crate) async fn move_original(
    pool: &PgPool,
    id: Uuid,
    name: &str,
    file: Uuid,
    data: Vec<u8>,
) -> Result<()> {
    if name.is_empty() {
        sqlx::query(
            "UPDATE swartz.textbook_images SET data=NULL,file_id=$2 WHERE id=$1 AND data=$3",
        )
        .bind(id)
        .bind(file)
        .bind(data)
        .execute(pool)
        .await?;
    } else {
        sqlx::query("UPDATE swartz.session_objects SET bytes=NULL,file_id=$2 WHERE thread_id=$1 AND NOT is_log AND bytes=$3 AND name=$4")
          .bind(id).bind(file).bind(data).bind(name).execute(pool).await?;
    }
    Ok(())
}
