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
/// Keep Rig's API path prefix but never persist URL credentials, query secrets or fragments.
/// Literal IPs bypass DNS, so apply the model client's network policy here as well.
fn normalize_base_url(raw: &str, local_root: Option<&str>) -> Result<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    let url = reqwest::Url::parse(raw).map_err(|_| Error::Invalid("invalid_base_url"))?;
    let root = url.as_str().trim_end_matches('/');
    if Some(root) == local_root {
        return Ok(root.to_owned());
    }
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url
            .domain()
            .is_some_and(|d| d.trim_end_matches('.') == "localhost")
        || reqwest_ssrf_guard::Acl::new()
            .deny_local_network()
            .validate_url(&url)
            .is_err()
    {
        return Err(Error::Invalid("invalid_base_url"));
    }
    Ok(root.to_owned())
}

/// Save a provider connection; saving does not claim the key has passed an inference request.
pub async fn create(
    state: &AppState,
    user: Uuid,
    provider: &str,
    label: Option<&str>,
    base_url: Option<&str>,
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
        base_url
            .map(|url| normalize_base_url(url, state.config.local_model_base_url.as_deref()))
            .transpose()?
            .as_deref(),
        (&sealed, &suffix(key)),
    )
    .await?;
    Ok(id)
}
/// Changing the destination requires a new key in the same request. A saved write-only
/// key must never be forwarded to another server through an endpoint-only edit.
pub async fn update(
    state: &AppState,
    user: Uuid,
    id: Uuid,
    label: Option<&str>,
    base_url: Option<&str>,
    key: Option<&str>,
) -> Result<()> {
    if base_url.is_some() && key.is_none() {
        return Err(Error::Invalid("endpoint_key_required"));
    }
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
        base_url
            .map(|url| normalize_base_url(url, state.config.local_model_base_url.as_deref()))
            .transpose()?
            .as_deref(),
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
/// Read the provider, destination and secret together so edits cannot split a key from its host.
pub(crate) async fn load(state: &AppState, user: Uuid, id: Uuid) -> Result<llm::Connection> {
    let credential = storage::connections::credential(&state.pool, user, id).await?;
    // Recheck saved addresses when the operator changes or removes the local exception.
    let base_url = credential
        .base_url
        .as_deref()
        .map(|url| normalize_base_url(url, state.config.local_model_base_url.as_deref()))
        .transpose()?;
    let key = open(
        &state.config.encryption_key,
        credential.owner_id,
        id,
        &credential.encrypted_api_key,
    )?;
    Ok(llm::Connection {
        catalog: state.catalog.borrow().clone(),
        provider_id: credential.provider_id,
        base_url,
        key,
    })
}

#[cfg(test)]
mod tests {
    //! Verify endpoint validation and credential ownership without database access.
    use super::{normalize_base_url, open, seal};
    use uuid::Uuid;

    /// Reject ambiguous destinations and local literals before saving or dispatch.
    #[test]
    fn gateway_requires_public_https() {
        for raw in [
            "http://example.com",
            "https://localhost/",
            "https://127.0.0.1",
            "https://[::1]/",
            "https://10.1.2.3",
            "https://user:pass@example.com",
            "https://example.com/?key=fixture",
            "https://example.com/#fragment",
        ] {
            assert!(normalize_base_url(raw, None).is_err(), "{raw}");
        }
    }

    /// The private root does not grant access to other addresses, ports or paths.
    #[test]
    fn local_root_is_exact() {
        let root = "http://10.1.2.3:8100/v1";
        assert_eq!(
            normalize_base_url(&format!("{root}/"), Some(root)).unwrap(),
            root
        );
        for other in [
            "http://10.1.2.4:8100/v1",
            "http://10.1.2.3:8101/v1",
            "http://10.1.2.3:8100/v2",
        ] {
            assert!(normalize_base_url(other, Some(root)).is_err());
        }
        assert!(normalize_base_url(root, None).is_err());
    }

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
