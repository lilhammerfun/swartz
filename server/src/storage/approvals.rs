//! One transaction-bound record of each decision across review surfaces.
use crate::models::{
    Error, Result,
    approval::{Decision, Review},
};
use sqlx::PgConnection;

/// The request owner holds its row lock. A second final decision cannot
/// trigger the approved operation, even if another entry point is added.
pub(crate) async fn record(
    db: &mut PgConnection,
    review: Review,
    decision: Decision,
) -> Result<()> {
    let row = sqlx::query(
        "INSERT INTO swartz.approval_decisions(request_id,run_id,user_id,subject,decision)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    )
    .bind(review.id)
    .bind(review.run)
    .bind(review.user)
    .bind(review.subject)
    .bind(decision)
    .execute(db)
    .await?;
    if row.rows_affected() != 1 {
        return Err(Error::Conflict("decision_expired"));
    }
    Ok(())
}
