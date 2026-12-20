//! Merge two verified workspaces only after reviewing their logins and data.
//! Any failed check or credential re-encryption rolls back the whole transfer.
use crate::{
    models::{Error, Result},
    services::connections,
    storage::{account_merge as merge, auth},
};
use sqlx::PgPool;
use uuid::Uuid;

/// The request ID selects a preview in this browser's session. Neither account ID
/// comes from the client. Revalidate the recent session and the exact visible terms
/// under lock before granting the combined set of logins access to either workspace.
pub(crate) async fn confirm(pool: &PgPool, key: &[u8; 32], session: &[u8], id: Uuid) -> Result<()> {
    let mut tx = pool.begin().await?;
    let (current, source) = merge::lock_owners(&mut tx, session, id).await?;
    if auth::link_owner(&mut tx, session).await? != current {
        return Err(Error::Unauthorized);
    }
    let reviewed = merge::take(&mut tx, session, id).await?;
    merge::revoke_others(&mut tx, session, current, source).await?;
    merge::lock_data(&mut tx, current, source).await?;
    if merge::summary(&mut tx, current, source).await? != reviewed {
        return Err(Error::Conflict("merge_changed"));
    }
    for secret in merge::secrets(&mut tx, current, source).await? {
        let plain = connections::open(key, source, secret.id, &secret.ciphertext)?;
        let sealed = connections::seal(key, current, secret.id, &plain)?;
        merge::transfer_secret(&mut tx, current, source, &secret, &sealed).await?;
    }
    merge::transfer(&mut tx, current, source).await?;
    tx.commit().await?;
    Ok(())
}
