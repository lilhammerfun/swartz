//! Bind OAuth attempts to a browser and create opaque application sessions.
use crate::{
    AppState, clients,
    models::{Error, Result},
    storage,
};
use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

/// Short-lived OAuth attempt, consumed once even on a failed callback.
pub struct Attempt {
    /// Raw PKCE verifier used for code exchange; never sent to the browser.
    pub verifier: String,
    /// Random cookie binding this attempt to the browser that initiated it.
    pub browser: String,
    /// Monotonic expiry deadline; a process restart requires a new login attempt.
    pub expires: Instant,
}
pub type Attempts = HashMap<String, Attempt>;

/// Generate independent cryptographic tokens for sessions, state and PKCE.
pub fn token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
/// Digest session tokens or PKCE verifiers without retaining the raw session value.
pub fn digest(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}

/// Register a ten-minute attempt and construct GitHub's authorization URL with no extra scope.
pub async fn start(state: &AppState) -> Result<(String, String)> {
    let nonce = token();
    let browser = token();
    let verifier = token();
    let challenge = URL_SAFE_NO_PAD.encode(digest(&verifier));
    let mut attempts = state.attempts.lock().await;
    attempts.retain(|_, attempt| attempt.expires > Instant::now());
    attempts.insert(
        nonce.clone(),
        Attempt {
            verifier,
            browser: browser.clone(),
            expires: Instant::now() + Duration::from_secs(600),
        },
    );
    let mut url = reqwest::Url::parse("https://github.com/login/oauth/authorize")
        .map_err(anyhow::Error::from)?;
    url.query_pairs_mut()
        .append_pair("client_id", &state.config.github_client_id)
        .append_pair("redirect_uri", &state.config.github_redirect_uri)
        .append_pair("state", &nonce)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");
    Ok((url.to_string(), browser))
}
/// Consume a matching callback and issue a new opaque session, never a GitHub token.
pub async fn finish(state: &AppState, nonce: &str, browser: &str, code: &str) -> Result<String> {
    let attempt = state
        .attempts
        .lock()
        .await
        .remove(nonce)
        .ok_or(Error::Unauthorized)?;
    if attempt.expires <= Instant::now() || attempt.browser != browser {
        return Err(Error::Unauthorized);
    }
    let identity =
        clients::github::identity(&state.http, &state.config, code, &attempt.verifier).await?;
    let user = storage::auth::upsert(&state.pool, &identity).await?;
    let token = token();
    storage::auth::create_session(&state.pool, user, &digest(&token)).await?;
    Ok(token)
}
