//! Persist reading choices on the user shared by all verified sign-in identities.
use crate::models::{Error, Result};
use sqlx::PgPool;
use uuid::Uuid;

/// A deleted or merged account must not receive a successful save response.
pub(crate) async fn set_themed_diagrams(pool: &PgPool, reader: Uuid, themed: bool) -> Result<()> {
    let updated = sqlx::query("UPDATE swartz.users SET themed_diagrams=$1 WHERE id=$2")
        .bind(themed)
        .bind(reader)
        .execute(pool)
        .await?;
    if updated.rows_affected() == 0 {
        return Err(Error::Unauthorized);
    }
    Ok(())
}
