//! Project settings and membership operations; deleting a project only ungroups its chats.
use crate::{
    AppState,
    models::{Result, nonempty, project::Project},
    storage::projects as store,
};
use uuid::Uuid;

/// Validate and save explicit settings without changing history or introducing background versions.
pub async fn save(
    state: &AppState,
    user: Uuid,
    id: Option<Uuid>,
    title: &str,
    background: &str,
) -> Result<Project> {
    nonempty(title)?;
    match id {
        Some(id) => store::update(&state.pool, user, id, title.trim(), background).await,
        None => store::create(&state.pool, user, title.trim(), background).await,
    }
}

/// Soft-delete and ungroup roots atomically; active generations and notebook data are unaffected.
pub async fn delete(state: &AppState, user: Uuid, id: Uuid) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    store::lock_for_delete(&mut tx, user, id).await?;
    store::detach_chats(&mut tx, user, id).await?;
    store::soft_delete(&mut tx, user, id).await?;
    tx.commit().await?;
    Ok(())
}
