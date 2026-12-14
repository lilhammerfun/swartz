//! Exchange the authorization code server-side. Only the Google userinfo endpoint
//! receives the short-lived access token. No token or profile data is logged.
use crate::{config::Google, models::identity::Identity};
use reqwest::Client;
use serde::Deserialize;
use std::time::Duration;

/// Only the access token is needed to fetch authenticated user information over TLS.
#[derive(Deserialize)]
struct Grant {
    /// Ephemeral bearer credential. Discard immediately after fetching the identity.
    access_token: String,
}

/// Minimal response to the openid and email scopes. Ignore names, photos and other claims.
#[derive(Deserialize)]
struct Profile {
    /// Stable Google account identifier.
    sub: String,
    /// Account label for settings, subject to change.
    email: String,
    /// The application requires a verified contact label.
    email_verified: bool,
}

/// Reject incomplete or unverified profiles before they can reach account storage.
fn verified(profile: Profile) -> anyhow::Result<Identity> {
    anyhow::ensure!(
        !profile.sub.trim().is_empty()
            && !profile.email.trim().is_empty()
            && profile.email_verified,
        "Google did not return a verified profile"
    );
    Ok(Identity::Google {
        subject: profile.sub,
        email: profile.email,
    })
}

/// Redeem only against Google's fixed endpoints using the same redirect URI and PKCE verifier.
/// Userinfo authenticates the subject directly; no unsigned ID-token claims are consumed.
pub(crate) async fn identity(
    http: &Client,
    google: &Google,
    code: &str,
    verifier: &str,
) -> anyhow::Result<Identity> {
    let grant: Grant = http
        .post("https://oauth2.googleapis.com/token")
        .timeout(Duration::from_secs(15))
        .form(&[
            ("client_id", google.client_id.as_str()),
            ("client_secret", google.client_secret.as_str()),
            ("redirect_uri", google.redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", verifier),
        ])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let profile = http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .timeout(Duration::from_secs(15))
        .bearer_auth(grant.access_token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    verified(profile)
}

#[cfg(test)]
mod tests {
    //! A contact email is never sufficient to identify a Google account.
    use super::*;

    /// Require both a permanent subject and a verified label.
    #[test]
    fn requires_verified_google_identity() {
        for (subject, verified_email) in [("", true), ("123", false)] {
            assert!(
                verified(Profile {
                    sub: subject.into(),
                    email: "owner@example.org".into(),
                    email_verified: verified_email
                })
                .is_err()
            );
        }
        assert!(
            matches!(verified(Profile {sub:"123".into(), email:"owner@example.org".into(),email_verified:true}), Ok(Identity::Google{subject,..}) if subject == "123")
        );
    }
}
