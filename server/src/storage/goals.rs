//! Owner-scoped goal snapshots. The project row serializes changes even before version one.
use super::projects;
use crate::models::{
    Error, Result,
    goals::{GoalRevision, GoalSummary},
    nonempty,
};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Read the head after the transaction has locked the owner's live project.
pub(super) async fn latest(db: &mut PgConnection, project: Uuid) -> Result<Option<GoalRevision>> {
    Ok(sqlx::query_as(
        "SELECT version, markdown, created_at FROM swartz.goal_revisions
         WHERE project_id=$1 ORDER BY version DESC LIMIT 1",
    )
    .bind(project)
    .fetch_optional(db)
    .await?)
}

/// Return None only for a visible project with no goal yet.
pub(crate) async fn current(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
) -> Result<Option<GoalRevision>> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let goal = latest(&mut tx, project).await?;
    tx.commit().await?;
    Ok(goal)
}

/// List every version newest first, keeping inaccessible projects distinct from empty history.
pub(crate) async fn history(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Vec<GoalSummary>> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let items = sqlx::query_as(
        "SELECT version, created_at FROM swartz.goal_revisions
         WHERE project_id=$1 ORDER BY version DESC",
    )
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(items)
}

/// A missing snapshot and an inaccessible project both return NotFound.
pub(crate) async fn revision(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    version: i64,
) -> Result<GoalRevision> {
    sqlx::query_as(
        "SELECT r.version, r.markdown, r.created_at FROM swartz.goal_revisions r
         JOIN swartz.projects p ON p.id=r.project_id
         WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND r.version=$3",
    )
    .bind(user)
    .bind(project)
    .bind(version)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}

/// Append approved Markdown under the caller's exclusive project lock, in the batch transaction.
/// None expects no goal. Restoring old content follows the same append path as any change.
pub(crate) async fn append(
    db: &mut PgConnection,
    project: Uuid,
    expected_version: Option<i64>,
    markdown: &str,
) -> Result<GoalRevision> {
    nonempty(markdown)?;
    let current = latest(&mut *db, project).await?;
    if current.as_ref().map(|goal| goal.version) != expected_version {
        return Err(Error::VersionConflict(serde_json::json!(current)));
    }
    if let Some(goal) = current
        && goal.markdown == markdown
    {
        return Ok(goal);
    }
    let goal = sqlx::query_as(
        "INSERT INTO swartz.goal_revisions(project_id, version, markdown) VALUES ($1,$2,$3)
         RETURNING version, markdown, created_at",
    )
    .bind(project)
    .bind(expected_version.unwrap_or(0) + 1)
    .bind(markdown)
    .fetch_one(db)
    .await?;

    Ok(goal)
}
