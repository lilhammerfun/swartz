//! Project SQL and membership of notes and root chats; every public lookup is scoped to its owner.
use crate::models::{Error, Result, project::Project};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Map persisted project fields to the public business value without exposing ownership metadata.
fn project((id, title, background): (Uuid, String, String)) -> Project {
    Project {
        id,
        title,
        background,
    }
}

/// List the account's live projects; deleted projects never appear in selectors.
pub async fn list(pool: &PgPool, user: Uuid) -> Result<Vec<Project>> {
    let rows = sqlx::query_as("SELECT id,title,background FROM swartz.projects WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC,id")
        .bind(user).fetch_all(pool).await?;
    Ok(rows.into_iter().map(project).collect())
}

/// Create a project with its initial optional background.
pub async fn create(pool: &PgPool, user: Uuid, title: &str, background: &str) -> Result<Project> {
    let row = sqlx::query_as("INSERT INTO swartz.projects(id,owner_id,title,background) VALUES($1,$2,$3,$4) RETURNING id,title,background")
        .bind(Uuid::new_v4()).bind(user).bind(title).bind(background).fetch_one(pool).await?;
    Ok(project(row))
}

/// Replace current settings; existing chats read this background on their next execution.
pub async fn update(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    title: &str,
    background: &str,
) -> Result<Project> {
    let row = sqlx::query_as("UPDATE swartz.projects SET title=$3,background=$4,updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,title,background")
        .bind(user).bind(id).bind(title).bind(background).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(project(row))
}

/// Protect a live destination from deletion until the membership transaction commits.
/// Membership changes lock the destination before the root thread, matching deletion order.
pub async fn destination(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM swartz.projects WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL FOR SHARE")
        .bind(user).bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Lock the project before detaching content; repeated deletion remains safe for the same owner.
pub async fn lock_for_delete(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        // Soft deletion leaves the key intact. A message holding its thread lock can
        // still reference this project when recording the last study interaction.
        "SELECT id FROM swartz.projects WHERE owner_id=$1 AND id=$2 FOR NO KEY UPDATE",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Release membership without rewriting document revisions. A stale editor cannot
/// reattach a removed project because saves lock a live destination first.
pub async fn detach_content(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.notes SET project_id=NULL WHERE owner_id=$1 AND project_id=$2")
        .bind(user)
        .bind(id)
        .execute(&mut *db)
        .await?;
    sqlx::query("UPDATE swartz.threads SET project_id=NULL WHERE owner_id=$1 AND project_id=$2")
        .bind(user)
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

/// Keep the project record while excluding it from normal reads and future model context.
pub async fn soft_delete(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.projects SET deleted_at=coalesce(deleted_at,now()),updated_at=now() WHERE owner_id=$1 AND id=$2")
        .bind(user).bind(id).execute(db).await?;
    Ok(())
}

/// Resolve the notebook and latest background together through the root for both root chats and any depth of subthread.
/// Missing or deleted threads fail; an ungrouped chat or empty project background returns None.
pub async fn chat_context(
    pool: &PgPool,
    user: Uuid,
    thread: Uuid,
) -> Result<(Option<Uuid>, Option<String>)> {
    sqlx::query_as("SELECT root.project_id, nullif(btrim(p.background),'') FROM swartz.threads t JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id LEFT JOIN swartz.projects p ON p.id=root.project_id AND p.owner_id=root.owner_id AND p.deleted_at IS NULL WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL")
        .bind(thread).bind(user).fetch_optional(pool).await?.ok_or(Error::NotFound)
}
