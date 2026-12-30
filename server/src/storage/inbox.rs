//! Project account notifications from current business records. Reading a message
//! never accepts an invitation or resolves a pending textbook review.
use crate::models::{Result, conversation::markdown_preview};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Page newest entries first. Identical timestamps are ordered by stable source ID.
pub(crate) async fn list(
    pool: &PgPool,
    user: Uuid,
    unread: bool,
    pending: bool,
    offset: u32,
    limit: i64,
) -> Result<Vec<Value>> {
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "SELECT details || jsonb_build_object('id',id,'kind',kind,'createdAt',occurred_at,'unread',unread)
         FROM swartz.inbox_items($1)
         WHERE (NOT $2 OR unread) AND (NOT $3 OR pending)
         ORDER BY occurred_at DESC,id LIMIT $4 OFFSET $5",
    )
    .bind(user)
    .bind(unread)
    .bind(pending)
    .bind(limit)
    .bind(i64::from(offset))
    .fetch_all(pool)
    .await?;
    for row in &mut rows {
        if let Some(markdown) = row["preview"].as_str() {
            row["preview"] = Value::String(markdown_preview(markdown, 160));
        }
    }
    Ok(rows)
}

/// Apply one or all read receipts to this account's visible items in one snapshot.
/// Concurrent readers and already withdrawn messages require no extra action.
pub(crate) async fn mark_read(pool: &PgPool, user: Uuid, item: Option<Uuid>) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.inbox_reads(user_id,item_id)
         SELECT $1,id FROM swartz.inbox_items($1) WHERE unread AND ($2::uuid IS NULL OR id=$2)
         ON CONFLICT DO NOTHING",
    )
    .bind(user)
    .bind(item)
    .execute(pool)
    .await?;
    Ok(())
}
