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

/// Only read the identity, verified email and optional photo from Google's UserInfo.
#[derive(Deserialize)]
struct Profile {
    /// Stable Google account identifier.
    sub: String,
    /// Account label for settings, subject to change.
    email: String,
    /// The application requires a verified contact label.
    email_verified: bool,
    /// Google can omit this claim even with the profile scope.
    picture: Option<String>,
}

/// Only allow Google-hosted HTTPS images. A missing or unusable photo never blocks sign-in.
fn avatar_url(picture: &str) -> Option<String> {
    let url = reqwest::Url::parse(picture).ok()?;
    (url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.domain()?.ends_with(".googleusercontent.com"))
    .then(|| url.into())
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
        avatar_url: profile.picture.as_deref().and_then(avatar_url),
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
                    email_verified: verified_email,
                    picture: None,
                })
                .is_err()
            );
        }
    }

    /// Accept a verified user with or without an image and discard unrelated profile fields.
    #[test]
    fn google_photo_is_optional() {
        let mut info = serde_json::json!({
            "sub":"123", "email":"owner@example.org", "email_verified":true, "name":"Unused"
        });
        let picture = "https://lh3.googleusercontent.com/a/example=s96-c";
        for (value, expected) in [
            (None, None),
            (Some(picture), Some(picture)),
            (Some("http://lh3.googleusercontent.com/a"), None),
            (
                Some("https://lh3.googleusercontent.com.example.org/a"),
                None,
            ),
            (Some("https://user@lh3.googleusercontent.com/a"), None),
            (Some("invalid"), None),
        ] {
            if let Some(value) = value {
                info["picture"] = value.into();
            }
            let profile = serde_json::from_value(info.clone()).unwrap();
            assert!(matches!(
                verified(profile),
                Ok(Identity::Google { subject, avatar_url, .. })
                    if subject == "123" && avatar_url.as_deref() == expected
            ));
        }
    }
}
