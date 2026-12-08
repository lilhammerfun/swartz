//! Atomic note editing and folder organization; optimistic conflicts never overwrite drafts.
use crate::{
    AppState,
    models::{Result, nonempty},
    storage::notes as store,
};
use serde_json::Value;
use uuid::Uuid;
/// Create or save a complete note under one directory/ownership transaction.
pub async fn save(
    state: &AppState,
    user: Uuid,
    target: Option<(Uuid, i64)>,
    title: &str,
    markdown: &str,
    folder: Option<Uuid>,
) -> Result<Value> {
    nonempty(title)?;
    let mut tx = state.pool.begin().await?;
    store::lock_owner(&mut tx, user).await?;
    store::destination(&mut tx, user, folder, None).await?;
    let value = if let Some((id, version)) = target {
        store::save_note(&mut tx, user, id, title, markdown, folder, version).await?
    } else {
        store::create_note(&mut tx, user, title, markdown, folder).await?
    };
    tx.commit().await?;
    Ok(value)
}
/// Persist a folder change while serializing ancestor validation with all directory changes.
pub async fn folder(
    state: &AppState,
    user: Uuid,
    id: Option<Uuid>,
    title: &str,
    parent: Option<Uuid>,
    version: Option<i64>,
) -> Result<Value> {
    nonempty(title)?;
    let mut tx = state.pool.begin().await?;
    store::lock_owner(&mut tx, user).await?;
    store::destination(&mut tx, user, parent, id).await?;
    let value = store::save_folder(&mut tx, user, id, title, parent, version).await?;
    tx.commit().await?;
    Ok(value)
}
/// Delete only the requested content type; note deletion never cascades to conversations.
pub async fn delete(
    state: &AppState,
    user: Uuid,
    id: Uuid,
    version: i64,
    folder: bool,
) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    store::lock_owner(&mut tx, user).await?;
    if folder {
        store::delete_folder(&mut tx, user, id, version).await?;
    } else {
        store::delete_note(&mut tx, user, id, version).await?;
    }
    tx.commit().await?;
    Ok(())
}
