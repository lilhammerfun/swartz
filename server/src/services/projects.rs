//! Project lifecycle operations that coordinate storage transactions with live run cancellation.
use crate::{AppState, models::Result, storage::projects as store};
use uuid::Uuid;

/// Soft-delete a project along with all of its chats, subthreads and notes in one transaction,
/// recording the stop for a background book in that same transaction. Signal
/// any active generation runs on the project's threads after commit.
///
/// Repeating deletion on an already soft-deleted project owned by the same user succeeds
/// idempotently without affecting other projects.
pub async fn delete(state: &AppState, user: Uuid, id: Uuid) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    store::lock_for_delete(&mut tx, user, id).await?;
    let cancelled = store::delete_content(&mut tx, user, id).await?;
    crate::storage::textbooks::drafts::request_stop(&mut tx, id).await?;
    store::soft_delete(&mut tx, user, id).await?;
    tx.commit().await?;
    for run in cancelled {
        state.runs.cancel(run).await;
    }
    Ok(())
}
