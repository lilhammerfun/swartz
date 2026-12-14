//! Exchange GitHub authorization codes and read stable user identities without retaining access tokens.
use crate::{config::Config, models::identity::Identity};
use serde::Deserialize;

/// Authenticated GitHub identity; names are display data, never ownership keys.
#[derive(Deserialize)]
struct Profile {
    /// Stable numeric GitHub user ID, unchanged when the login name changes.
    pub id: i64,
    /// Current GitHub login name, used for display only.
    pub login: String,
    /// Optional display name; the login name is used when absent.
    pub name: Option<String>,
}
/// Exchange once and fetch /user; errors omit provider payloads and secrets.
pub async fn identity(
    http: &reqwest::Client,
    config: &Config,
    code: &str,
    verifier: &str,
) -> anyhow::Result<Identity> {
    #[derive(Deserialize)]
    struct Token {
        /// Single-use access to the authenticated profile; never stored in Swartz.
        access_token: String,
    }
    let response = http
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", config.github_client_id.as_str()),
            ("client_secret", config.github_client_secret.as_str()),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", config.github_redirect_uri.as_str()),
        ])
        .send()
        .await?;
    anyhow::ensure!(
        response.status().is_success(),
        "GitHub code exchange failed"
    );
    let token: Token = response
        .json()
        .await
        .map_err(|_| anyhow::anyhow!("GitHub rejected authorization"))?;
    let profile: Profile = http
        .get("https://api.github.com/user")
        .bearer_auth(token.access_token)
        .header("User-Agent", "Swartz")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(Identity::GitHub {
        id: profile.id,
        login: profile.login,
        name: profile.name,
    })
}
