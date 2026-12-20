//! Single-instance passwordless sign-in. Only a browser-bound code MAC and a bounded
//! delivery history are retained in memory. A restart invalidates outstanding codes.
use crate::{
    AppState,
    clients::resend,
    models::{Error, Result, identity::Identity},
    services::auth,
};
use email_address::{EmailAddress, Options};
use hmac::{Hmac, Mac};
use rand::{Rng, rngs::OsRng};
use sha2::Sha256;
use std::{
    collections::{HashMap, VecDeque},
    time::{Duration, Instant},
};

const LIFETIME: Duration = Duration::from_secs(600);
const INVALID: Error = Error::Invalid("invalid_code");

/// A single delivery. A newer successful delivery replaces the previous code for this address.
struct Challenge {
    /// Only the browser holding this random cookie can consume an attempt.
    browser_hash: Vec<u8>,
    /// HMAC of the six digits, keyed with the random browser cookie.
    tag: Vec<u8>,
    /// Session digest captured at link initiation. None means sign-in or first registration.
    link: Option<Vec<u8>>,
    /// Monotonic deadline measured from issuance.
    expires: Instant,
    /// Only incorrect proofs from this browser count toward the five-guess limit.
    remaining: u8,
}

/// The server has one active executor. The lock is held for local state changes only.
#[derive(Default)]
pub struct Codes {
    /// Indexed by a digest of the canonical mailbox; expired entries are pruned on new requests.
    pending: HashMap<Vec<u8>, Challenge>,
    /// One hour of delivery reservations, including unsuccessful attempts.
    sent: VecDeque<(Instant, Vec<u8>)>,
}

/// Accept a single mailbox, not an address list or display name. Preserve dots and plus tags.
pub(crate) fn canonical(value: &str) -> Result<String> {
    let email = value.trim().to_lowercase();
    if email.len() > 254 || email.contains([',', ';', '"']) || email.chars().any(char::is_control) {
        return Err(Error::Invalid("invalid_email"));
    }
    EmailAddress::parse_with_options(
        &email,
        Options::default()
            .with_required_tld()
            .without_domain_literal()
            .without_display_text(),
    )
    .map_err(|_| Error::Invalid("invalid_email"))?;
    Ok(email)
}

/// The server never keeps the short code or its high-entropy cookie in the pending record.
fn proof(browser: &str, code: &str) -> Hmac<Sha256> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(browser.as_bytes()).expect("HMAC accepts any key size");
    mac.update(code.as_bytes());
    mac
}

impl Codes {
    /// Reserve before sending so concurrent requests cannot bypass the cooldown. Use the
    /// same limits for registration and login without looking up a user's account.
    fn reserve(&mut self, address: &[u8], now: Instant) -> Result<()> {
        self.pending.retain(|_, challenge| challenge.expires > now);
        while self
            .sent
            .front()
            .is_some_and(|(time, _)| now.duration_since(*time) >= Duration::from_secs(3600))
        {
            self.sent.pop_front();
        }
        let mut recent = 0;
        let mut per_address = 0;
        for (time, recipient) in &self.sent {
            let last_minute = now.duration_since(*time) < Duration::from_secs(60);
            if last_minute {
                recent += 1;
            }
            if recipient == address {
                if last_minute {
                    return Err(Error::TooManyCodes);
                }
                per_address += 1;
            }
        }
        if recent >= 10 || per_address >= 5 {
            return Err(Error::TooManyCodes);
        }
        self.sent.push_back((now, address.to_vec()));
        Ok(())
    }

    /// Save only after successful delivery. An upstream outage does not destroy a working code.
    fn issue(
        &mut self,
        address: Vec<u8>,
        browser: &str,
        code: &str,
        link: Option<Vec<u8>>,
        now: Instant,
    ) {
        self.pending.insert(
            address,
            Challenge {
                browser_hash: auth::digest(browser),
                tag: proof(browser, code).finalize().into_bytes().to_vec(),
                link,
                expires: now + LIFETIME,
                remaining: 5,
            },
        );
    }

    /// Consume a correct code before any async database work, preventing concurrent reuse.
    fn verify(
        &mut self,
        address: &[u8],
        browser: &str,
        code: &str,
        now: Instant,
    ) -> Result<Option<Vec<u8>>> {
        let challenge = self.pending.get_mut(address).ok_or(INVALID)?;
        if challenge.expires <= now {
            self.pending.remove(address);
            return Err(INVALID);
        }
        if challenge.browser_hash != auth::digest(browser) {
            return Err(INVALID);
        }
        if proof(browser, code).verify_slice(&challenge.tag).is_err() {
            challenge.remaining -= 1;
            if challenge.remaining == 0 {
                self.pending.remove(address);
            }
            return Err(INVALID);
        }
        Ok(self.pending.remove(address).ok_or(INVALID)?.link)
    }
}

/// Deliver one code. No user is looked up, created or linked before verification succeeds.
pub(crate) async fn request(
    state: &AppState,
    value: &str,
    link: Option<Vec<u8>>,
) -> Result<String> {
    let config = state.config.resend.as_ref().ok_or(Error::NotFound)?;
    let email = canonical(value)?;
    let address = auth::digest(&email);
    state.codes.lock().await.reserve(&address, Instant::now())?;
    let browser = auth::token();
    let code = format!("{:06}", OsRng.gen_range(0..1_000_000));
    resend::deliver(&state.http, config, &email, &code, link.is_some())
        .await
        .map_err(|_| Error::Invalid("email_delivery_failed"))?;
    state
        .codes
        .lock()
        .await
        .issue(address, &browser, &code, link, Instant::now());
    Ok(browser)
}

/// Verify the submitted mailbox and opaque cookie together and honor only the stored intent.
pub(crate) async fn confirm(
    state: &AppState,
    value: &str,
    browser: &str,
    code: &str,
    linking: bool,
    current: Option<Vec<u8>>,
) -> Result<auth::Completion> {
    let email = canonical(value)?;
    let link =
        state
            .codes
            .lock()
            .await
            .verify(&auth::digest(&email), browser, code, Instant::now())?;
    if linking != link.is_some() {
        return Err(INVALID);
    }
    auth::complete(state, Identity::Email(email), link, current).await
}

#[cfg(test)]
mod tests {
    //! Verify delivery controls and exercise the HTTP session flow without sending mail.
    use super::*;
    use crate::config::{Config, Google, Resend};
    use reqwest::{Client, StatusCode, header};
    use serde_json::{Value, json};
    use sqlx::PgPool;

    /// Address normalization preserves mailbox distinctions and rejects multiple recipients.
    #[test]
    fn only_one_mailbox() {
        assert_eq!(
            canonical(" Alice.Example+tag@Example.COM ").unwrap(),
            "alice.example+tag@example.com"
        );
        for value in [
            "foo@localhost",
            "A <a@example.org>",
            "a@example.org,b@example.org",
            "a@example.org\r\nBcc: b@example.org",
            "",
            "missing",
        ] {
            assert!(canonical(value).is_err());
        }
    }

    /// Browser mismatch cannot consume a legitimate guess. Codes expire and become unusable after success.
    #[test]
    fn browser_expiry_and_attempts() {
        let mut codes = Codes::default();
        let now = Instant::now();
        let address = b"address";
        let issue = |codes: &mut Codes| {
            codes.issue(address.to_vec(), "browser", "000012", Some(vec![2]), now)
        };
        issue(&mut codes);
        for _ in 0..5 {
            assert!(codes.verify(address, "other", "000012", now).is_err());
        }
        assert_eq!(
            codes.verify(address, "browser", "000012", now).unwrap(),
            Some(vec![2])
        );
        assert!(codes.verify(address, "browser", "000012", now).is_err());
        issue(&mut codes);
        assert!(
            codes
                .verify(address, "browser", "000012", now + LIFETIME)
                .is_err()
        );
        issue(&mut codes);
        for _ in 0..5 {
            assert!(codes.verify(address, "browser", "123456", now).is_err());
        }
        assert!(codes.verify(address, "browser", "000012", now).is_err());
        issue(&mut codes);
        codes.issue(address.to_vec(), "new", "900000", None, now);
        assert!(codes.verify(address, "browser", "000012", now).is_err());
        assert!(codes.verify(address, "new", "900000", now).is_ok());
    }

    /// Check the resend window, hourly recipient quota and burst limit across new addresses.
    #[test]
    fn limit_deliveries_before_provider_contact() {
        let mut codes = Codes::default();
        let now = Instant::now();
        for i in 0..5 {
            let next = now + Duration::from_secs(i * 60);
            assert!(codes.reserve(b"a", next).is_ok());
            assert!(codes.reserve(b"a", next + Duration::from_secs(59)).is_err());
        }
        assert!(codes.reserve(b"a", now + Duration::from_secs(301)).is_err());
        let later = now + Duration::from_secs(3600);
        assert!(codes.reserve(b"a", later).is_ok());
        for i in 0..9 {
            assert!(codes.reserve(&[i], later).is_ok());
        }
        assert!(codes.reserve(b"b", later).is_err());
    }

    /// Check the public request and callback contracts, replacing only the external issuer and mail delivery.
    #[sqlx::test]
    #[ignore = "requires PostgreSQL with permission to create test databases"]
    async fn login_api(pool: PgPool) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let mut config = Config::test(&origin);
        config.google = Some(Google {
            client_id: "web".into(),
            client_secret: "client-secret".into(),
            redirect_uri: format!("{origin}/api/v1/auth/google/callback"),
        });
        config.resend = Some(Resend {
            api_key: "sender-secret".into(),
            from: "test@example.org".into(),
        });
        let state = crate::state(config, pool.clone()).unwrap();
        let router = crate::router(state.clone());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let base = format!("{origin}/api/v1");
        let methods: Value = client
            .get(format!("{base}/auth/methods"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(methods, json!({"github":true,"google":true,"email":true}));
        let code_url = format!("{base}/auth/email/start");
        let rejected = client
            .post(code_url)
            .header(header::ORIGIN, "https://example.net")
            .json(&json!({"email":"test@example.org"}))
            .send()
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(rejected.headers()["cache-control"], "no-store");
        assert!(state.codes.lock().await.sent.is_empty());
        let email = "test@example.org";
        state.codes.lock().await.issue(
            auth::digest(email),
            "proof",
            "012345",
            None,
            Instant::now(),
        );
        let verify = |cookie: &str| {
            client
                .post(format!("{base}/auth/email/verify"))
                .header(header::ORIGIN, &origin)
                .header(header::COOKIE, cookie)
                .json(&json!({"email":email,"code":"012345","linking":false}))
        };
        assert_eq!(
            verify("swartz_code=other").send().await.unwrap().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        // A second tab can replace the cookie. Its link code must never sign in on this form.
        let link_email = "link@example.org";
        state.codes.lock().await.issue(
            auth::digest(link_email),
            "link-proof",
            "987654",
            Some(auth::digest("session")),
            Instant::now(),
        );
        let wrong_form = client
            .post(format!("{base}/auth/email/verify"))
            .header(header::ORIGIN, &origin)
            .header(header::COOKIE, "swartz_code=link-proof")
            .json(&json!({"email":link_email,"code":"987654","linking":false}))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong_form.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert!(!wrong_form.headers().contains_key(header::SET_COOKIE));
        let response = verify("swartz_code=proof").send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let session = response
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .map(|v| v.to_str().unwrap())
            .find(|s| s.starts_with("swartz_session="))
            .unwrap();
        assert!(session.contains("HttpOnly") && session.contains("SameSite=Lax"));
        let session = session.split(';').next().unwrap().to_owned();
        assert_eq!(
            verify("swartz_code=proof").send().await.unwrap().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        // A live session bypasses the login page before the browser loads its scripts.
        let entry = client
            .get(&origin)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(entry.status(), StatusCode::SEE_OTHER);
        assert_eq!(entry.headers()[header::LOCATION], "/chat/");
        assert_eq!(entry.headers()[header::CACHE_CONTROL], "private, no-store");
        let get_session = || {
            client
                .get(format!("{base}/session"))
                .header(header::COOKIE, &session)
        };
        let account: Value = get_session().send().await.unwrap().json().await.unwrap();
        assert_eq!(account["identities"][0]["label"], email);
        assert!(account["githubLogin"].is_null());
        let start = client
            .get(format!("{base}/auth/google/start"))
            .send()
            .await
            .unwrap();
        assert_eq!(start.status(), StatusCode::TEMPORARY_REDIRECT);
        let url = reqwest::Url::parse(start.headers()["location"].to_str().unwrap()).unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        let query = url.query_pairs().collect::<HashMap<_, _>>();
        assert_eq!(query["scope"], "openid email profile");
        assert_eq!(query["code_challenge_method"], "S256");
        assert_eq!(
            query["redirect_uri"],
            format!("{base}/auth/google/callback")
        );
        assert!(!url.as_str().contains("client-secret"));
        let browser = start.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .strip_prefix("swartz_oauth=")
            .unwrap();
        use crate::models::identity::Provider;
        assert!(
            auth::consume(&state, Provider::GitHub, &query["state"], browser)
                .await
                .is_err()
        );
        assert!(
            auth::consume(&state, Provider::Google, &query["state"], browser)
                .await
                .is_err()
        );
        let link = || {
            client
                .post(format!("{base}/auth/google/link"))
                .header(header::ORIGIN, &origin)
                .header(header::COOKIE, &session)
        };
        let start_link = link().send().await.unwrap();
        assert_eq!(start_link.status(), StatusCode::OK);
        let body: Value = start_link.json().await.unwrap();
        let link_url = reqwest::Url::parse(body["url"].as_str().unwrap()).unwrap();
        assert!(
            link_url
                .query_pairs()
                .any(|(k, v)| k == "scope" && v == query["scope"])
        );
        // Verifying an existing email from settings can only offer a merge.
        let other = crate::storage::auth::upsert(&pool, &Identity::Email(link_email.into()))
            .await
            .unwrap();
        let hash = auth::digest(session.strip_prefix("swartz_session=").unwrap());
        state.codes.lock().await.issue(
            auth::digest(link_email),
            "second-proof",
            "000123",
            Some(hash.clone()),
            Instant::now(),
        );
        let existing = client
            .post(format!("{base}/auth/email/verify"))
            .header(header::ORIGIN, &origin)
            .header(
                header::COOKIE,
                format!("{session}; swartz_code=second-proof"),
            )
            .json(&json!({"email":link_email,"code":"000123","linking":true}))
            .send()
            .await
            .unwrap();
        assert_eq!(existing.status(), StatusCode::OK);
        assert!(
            !existing.headers()["set-cookie"]
                .to_str()
                .unwrap()
                .contains("swartz_session")
        );
        assert_eq!(
            existing.json::<Value>().await.unwrap(),
            json!({"linked":false,"merge":true})
        );
        assert_eq!(
            get_session()
                .send()
                .await
                .unwrap()
                .json::<Value>()
                .await
                .unwrap(),
            account
        );
        let review = crate::storage::account_merge::preview(&pool, &hash)
            .await
            .unwrap();
        assert_eq!(review["other"]["identities"][0]["label"], link_email);
        let confirm = |caller: &str| {
            client
                .post(format!("{base}/auth/merge"))
                .header(header::ORIGIN, caller)
                .header(header::COOKIE, &session)
                .json(&json!({"id":review["id"]}))
        };
        assert_eq!(
            confirm("https://example.net")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        sqlx::query("UPDATE swartz.auth_sessions SET created_at=now()-interval '16 minutes'")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            link().send().await.unwrap().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        assert_eq!(get_session().send().await.unwrap().status(), StatusCode::OK);
        assert_eq!(
            confirm(&origin).send().await.unwrap().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        assert_eq!(
            crate::storage::auth::upsert(&pool, &Identity::Email(link_email.into()))
                .await
                .unwrap(),
            other
        );
        client
            .post(format!("{base}/auth/logout"))
            .header(header::ORIGIN, &origin)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap();
        assert_eq!(
            get_session().send().await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
        assert!(
            crate::storage::account_merge::preview(&pool, &hash)
                .await
                .is_err()
        );
        server.abort();
    }
}
