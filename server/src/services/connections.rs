//! Persist BYOK connections using authenticated encryption bound to account and connection identity.
use crate::{
    AppState,
    clients::llm,
    models::{Error, Result, nonempty},
    storage,
};
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, AeadCore, OsRng, Payload},
};
use uuid::Uuid;

/// Encrypt with a fresh nonce; output format is version, nonce, ciphertext and authentication tag.
pub fn seal(key: &[u8; 32], user: Uuid, id: Uuid, plain: &str) -> Result<Vec<u8>> {
    let cipher = Aes256Gcm::new(key.into());
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let aad = format!("{user}:{id}");
    let encrypted = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: plain.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| anyhow::anyhow!("Credential encryption failed"))?;
    Ok([vec![1], nonce.to_vec(), encrypted].concat())
}
/// Decrypt only for the bound owner and connection; malformed values fail without leaking secrets.
pub fn open(key: &[u8; 32], user: Uuid, id: Uuid, sealed: &[u8]) -> Result<String> {
    if sealed.len() < 29 || sealed[0] != 1 {
        return Err(anyhow::anyhow!("Invalid encrypted credential").into());
    }
    let aad = format!("{user}:{id}");
    let cipher = Aes256Gcm::new(key.into());
    let plain = cipher
        .decrypt(
            Nonce::from_slice(&sealed[1..13]),
            Payload {
                msg: &sealed[13..],
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| anyhow::anyhow!("Credential decryption failed"))?;
    String::from_utf8(plain).map_err(|_| anyhow::anyhow!("Invalid credential encoding").into())
}
/// Save a provider connection; saving does not claim the key has passed an inference request.
pub async fn create(
    state: &AppState,
    user: Uuid,
    provider: &str,
    label: Option<&str>,
    key: &str,
) -> Result<Uuid> {
    nonempty(key)?;
    llm::validate_provider(provider)?;
    let label = label.unwrap_or(provider);
    nonempty(label)?;
    let id = Uuid::new_v4();
    let sealed = seal(&state.config.encryption_key, user, id, key)?;
    storage::connections::insert(
        &state.pool,
        user,
        id,
        provider,
        label,
        &sealed,
        &suffix(key),
    )
    .await?;
    Ok(id)
}
/// Replace the existing key or label while preserving account ownership.
pub async fn update(
    state: &AppState,
    user: Uuid,
    id: Uuid,
    label: Option<&str>,
    key: Option<&str>,
) -> Result<()> {
    if let Some(label) = label {
        nonempty(label)?;
    }
    if let Some(key) = key {
        nonempty(key)?;
    }
    let sealed = key
        .map(|key| seal(&state.config.encryption_key, user, id, key))
        .transpose()?;
    let suffix = key.map(suffix);
    storage::connections::update(
        &state.pool,
        user,
        id,
        label,
        sealed.as_deref(),
        suffix.as_deref(),
    )
    .await
}
/// Return a short suffix for recognizable credentials without exposing short keys entirely.
pub(crate) fn suffix(key: &str) -> String {
    if key.chars().count() <= 8 {
        String::new()
    } else {
        key.chars()
            .rev()
            .take(4)
            .collect::<String>()
            .chars()
            .rev()
            .collect()
    }
}
/// Resolve an account's credential for the selected provider, never from process model variables.
pub async fn key(state: &AppState, user: Uuid, id: Uuid, provider: &str) -> Result<String> {
    let credential = storage::connections::credential(&state.pool, user, id).await?;
    if credential.provider_id != provider {
        return Err(Error::Invalid("provider_mismatch"));
    }
    open(
        &state.config.encryption_key,
        credential.owner_id,
        id,
        &credential.encrypted_api_key,
    )
}

#[cfg(test)]
mod tests {
    //! Verify credential ownership binding without database access.
    use super::{open, seal};
    use uuid::Uuid;

    /// A stored key decrypts only with the original account, connection and encryption key.
    #[test]
    fn credentials_are_bound_to_owner_and_connection() {
        let user = Uuid::new_v4();
        let connection = Uuid::new_v4();
        let key = [3; 32];
        let encrypted = seal(&key, user, connection, "secret").unwrap();
        assert_eq!(open(&key, user, connection, &encrypted).unwrap(), "secret");
        assert!(open(&key, Uuid::new_v4(), connection, &encrypted).is_err());
        assert!(open(&key, user, Uuid::new_v4(), &encrypted).is_err());
        assert!(open(&[4; 32], user, connection, &encrypted).is_err());
    }
}
