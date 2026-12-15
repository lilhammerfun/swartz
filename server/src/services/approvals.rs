//! Shared review operation for chat drafts and editorial changes.
use crate::{
    models::{
        Result,
        approval::{Decision, Review},
    },
    storage,
};
use sqlx::PgConnection;

/// Called inside the transaction owning the locked preview. Only a fresh
/// approval runs the business write. Failure rolls the decision back with it.
pub(crate) async fn decide<T>(
    db: &mut PgConnection,
    review: Review,
    decision: Decision,
    apply: impl AsyncFnOnce(&mut PgConnection) -> Result<T>,
) -> Result<Option<T>> {
    storage::approvals::record(db, review, decision).await?;
    if decision == Decision::Approve {
        return apply(db).await.map(Some);
    }
    Ok(None)
}
