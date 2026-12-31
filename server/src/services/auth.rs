//! Browser-bound authorization attempts and common sign-in/link completion.
//! Provider proofs cannot select a Swartz user by a shared email address.
use crate::{
    AppState, clients,
    models::{
        Error, Result,
        identity::{Identity, Provider},
    },
    storage,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

/// Short-lived OAuth attempt. The server records issuer and purpose before leaving Swartz.
pub struct Attempt {
    /// Raw PKCE verifier sent only to the selected issuer at exchange.
    verifier: String,
    /// Random cookie binding this attempt to the browser that initiated it.
    browser: String,
    /// Monotonic expiry deadline; restarting the single executor requires a fresh attempt.
    expires: Instant,
    /// Only the matching callback may redeem this code.
    provider: Provider,
    /// Initiating session digest for an explicit link, absent on normal sign-in.
    pub(crate) link: Option<Vec<u8>>,
}
pub type Attempts = HashMap<String, Attempt>;

/// A completed link preserves the existing browser session. Sign-in issues a fresh opaque cookie.
pub(crate) enum Completion {
    SignedIn(String),
    Linked,
    /// Both logins have been verified. Ownership stays separate until explicit consent.
    MergeRequired,
}

/// Generate independent cryptographic tokens for sessions, state, browser bindings and PKCE.
pub fn token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Digest session tokens or PKCE verifiers without retaining the raw session value.
pub fn digest(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}

/// Exchange verified proof for a session or attach it to the original live session only.
pub(crate) async fn complete(
    state: &AppState,
    identity: Identity,
    initiating_session: Option<Vec<u8>>,
    current: Option<Vec<u8>>,
) -> Result<Completion> {
    // Recheck at redemption so a challenge cannot outlive the review window.
    let until = match &identity {
        Identity::Email(address) => {
            super::email::review(&state.config, address, initiating_session.is_some())?
                .map(|demo| demo.until)
        }
        _ => None,
    };
    if let Some(hash) = initiating_session {
        if current.as_ref() != Some(&hash) {
            return Err(Error::Unauthorized);
        }
        return link(&state.pool, &hash, &identity).await;
    }
    let user = storage::auth::upsert(&state.pool, &identity).await?;
    let token = token();
    storage::auth::create_session_until(&state.pool, user, &digest(&token), until).await?;
    Ok(Completion::SignedIn(token))
}

/// Only an explicit link may prepare a merge. Never switch the initiating browser's account.
pub(crate) async fn link(
    pool: &sqlx::PgPool,
    hash: &[u8],
    identity: &Identity,
) -> Result<Completion> {
    let mut tx = pool.begin().await?;
    let current = storage::auth::link_owner(&mut tx, hash).await?;
    let owner = storage::auth::save_identity(&mut tx, identity, Some(current)).await?;
    let result = if current == owner {
        Completion::Linked
    } else {
        storage::account_merge::propose(&mut tx, hash, current, owner).await?;
        Completion::MergeRequired
    };
    tx.commit().await?;
    Ok(result)
}

/// Register a ten-minute attempt and create a redirect with issuer-specific minimal scopes.
pub(crate) async fn start(
    state: &AppState,
    provider: Provider,
    link: Option<Vec<u8>>,
) -> Result<(String, String)> {
    let (endpoint, settings) = match provider {
        Provider::GitHub => (
            "https://github.com/login/oauth/authorize",
            &state.config.github,
        ),
        Provider::Google => (
            "https://accounts.google.com/o/oauth2/v2/auth",
            &state.config.google,
        ),
    };
    let oauth = settings.as_ref().ok_or(Error::NotFound)?;
    let (id, redirect) = (&oauth.client_id, &oauth.redirect_uri);
    let mut url = reqwest::Url::parse(endpoint).map_err(anyhow::Error::from)?;
    if provider == Provider::Google {
        url.query_pairs_mut()
            .append_pair("scope", "openid email profile")
            .append_pair("response_type", "code");
    }
    if provider == Provider::Google || link.is_some() {
        url.query_pairs_mut()
            .append_pair("prompt", "select_account");
    }
    let nonce = token();
    let browser = token();
    let verifier = token();
    let challenge = URL_SAFE_NO_PAD.encode(digest(&verifier));
    url.query_pairs_mut()
        .append_pair("client_id", id)
        .append_pair("redirect_uri", redirect)
        .append_pair("state", &nonce)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");
    let mut attempts = state.attempts.lock().await;
    attempts.retain(|_, attempt| attempt.expires > Instant::now());
    attempts.insert(
        nonce,
        Attempt {
            verifier,
            browser: browser.clone(),
            provider,
            link,
            expires: Instant::now() + Duration::from_secs(600),
        },
    );
    Ok((url.to_string(), browser))
}

/// Consume state once, including on cancellation. Reject a different issuer or browser.
pub(crate) async fn consume(
    state: &AppState,
    provider: Provider,
    nonce: &str,
    browser: &str,
) -> Result<Attempt> {
    let attempt = state
        .attempts
        .lock()
        .await
        .remove(nonce)
        .ok_or(Error::Unauthorized)?;
    if attempt.expires <= Instant::now()
        || attempt.browser != browser
        || attempt.provider != provider
    {
        return Err(Error::Unauthorized);
    }
    Ok(attempt)
}

/// Only a code that passed state, browser and issuer checks is sent for exchange.
pub(crate) async fn finish(
    state: &AppState,
    attempt: Attempt,
    code: &str,
    current: Option<Vec<u8>>,
) -> Result<Completion> {
    let identity = match attempt.provider {
        Provider::GitHub => {
            clients::github::identity(
                &state.http,
                state.config.github.as_ref().ok_or(Error::NotFound)?,
                code,
                &attempt.verifier,
            )
            .await?
        }
        Provider::Google => {
            clients::google::identity(
                &state.http,
                state.config.google.as_ref().ok_or(Error::NotFound)?,
                code,
                &attempt.verifier,
            )
            .await?
        }
    };
    complete(state, identity, attempt.link, current).await
}
