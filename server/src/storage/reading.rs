//! Persist reading choices on the user shared by all verified sign-in identities.
use crate::models::{Error, Result};
use sqlx::PgPool;
use uuid::Uuid;

/// A deleted or merged account must not receive a successful save response.
pub(crate) async fn save(
    pool: &PgPool,
    reader: Uuid,
    themed: bool,
    minutes: Option<i32>,
) -> Result<()> {
    validate_idle(minutes)?;
    let updated = sqlx::query("UPDATE swartz.users SET themed_diagrams=$1,textbook_idle_minutes=coalesce($3,textbook_idle_minutes) WHERE id=$2")
        .bind(themed)
        .bind(reader).bind(minutes)
        .execute(pool)
        .await?;
    if updated.rows_affected() == 0 {
        return Err(Error::Unauthorized);
    }
    Ok(())
}

/// Account and project settings expose the same idle durations.
pub(crate) fn validate_idle(minutes: Option<i32>) -> Result<()> {
    match minutes {
        None | Some(15 | 30 | 60) => Ok(()),
        _ => Err(Error::Invalid("invalid_textbook_idle_minutes")),
    }
}
