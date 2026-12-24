//! Pair a desktop cookie with explicit consent from a signed-in browser. Like the
//! OAuth attempts, these requests live in the single server process until restart.
//! Only the desktop can exchange an approval for a separate database session.

use crate::{
    AppState,
    models::{Error, Result},
    services::auth,
    storage,
};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
use uuid::Uuid;

/// Bound the anonymous cookie and its server record to the same ten-minute window.
pub(crate) const LIFETIME_SECONDS: u32 = 600;

/// The public request ID selects a pairing. Neither that ID nor the displayed
/// comparison code authenticates the desktop or the approving browser.
struct Request {
    /// Digest of the HttpOnly cookie issued to the originating desktop.
    desktop: Vec<u8>,
    /// Deadline measured from creation, never extended by polling or approval.
    expires: Instant,
    /// Digest of the approving session, absent until the account owner consents.
    browser: Option<Vec<u8>>,
}

/// The caller holds the application mutex only for these in-memory transitions.
#[derive(Default)]
pub(crate) struct Requests(HashMap<Uuid, Request>);

impl Requests {
    /// Replace an earlier attempt by this desktop and discard abandoned requests.
    pub(crate) fn start(&mut self, previous: Option<&[u8]>, desktop: Vec<u8>) -> Uuid {
        let now = Instant::now();
        self.0.retain(|_, request| {
            request.expires > now && Some(request.desktop.as_slice()) != previous
        });
        let id = Uuid::new_v4();
        self.0.insert(
            id,
            Request {
                desktop,
                expires: now + Duration::from_secs(LIFETIME_SECONDS.into()),
                browser: None,
            },
        );
        id
    }

    /// Expired, declined and already exchanged links all require a fresh sign-in.
    fn active(&mut self, id: Uuid) -> Result<&mut Request> {
        self.0
            .get_mut(&id)
            .filter(|request| request.expires > Instant::now())
            .ok_or(Error::Invalid("desktop_login_closed"))
    }

    /// Never invite a second browser to override a previous approval.
    fn pending(&mut self, id: Uuid) -> Result<&mut Request> {
        let request = self.active(id)?;
        if request.browser.is_some() {
            return Err(Error::Invalid("desktop_login_closed"));
        }
        Ok(request)
    }

    /// Display the same short reference on both screens only while awaiting consent.
    pub(crate) fn preview(&mut self, id: Uuid) -> Result<String> {
        self.pending(id)?;
        Ok(comparison_code(id))
    }

    /// Only the first browser decision counts. A decline removes the request immediately.
    pub(crate) fn decide(&mut self, id: Uuid, browser: Option<Vec<u8>>) -> Result<()> {
        let request = self.pending(id)?;
        if browser.is_some() {
            request.browser = browser;
        } else {
            self.0.remove(&id);
        }
        Ok(())
    }

    /// A different WebView must not consume or cancel an attempt, even with its ID.
    fn owned(&mut self, id: Uuid, desktop: &[u8]) -> Result<&Request> {
        let request = self.active(id)?;
        if request.desktop != desktop {
            return Err(Error::Unauthorized);
        }
        Ok(request)
    }

    /// Stop polling explicitly, including when approval raced with cancellation.
    pub(crate) fn cancel(&mut self, id: Uuid, desktop: &[u8]) -> Result<()> {
        self.owned(id, desktop)?;
        self.0.remove(&id);
        Ok(())
    }

    /// Leave pending requests intact. Consume an approval before database I/O so
    /// concurrent polls cannot mint two sessions, including after a failed exchange.
    fn redeem(&mut self, id: Uuid, desktop: &[u8]) -> Result<Option<Vec<u8>>> {
        if self.owned(id, desktop)?.browser.is_none() {
            return Ok(None);
        }
        Ok(self.0.remove(&id).and_then(|request| request.browser))
    }
}

/// A short prefix is sufficient for visual comparison. All operations use the full UUID.
pub(crate) fn comparison_code(id: Uuid) -> String {
    format!("{:08X}", id.as_fields().0)
}

/// Return no cookie while waiting. After consent, issue a fresh token independent
/// of the browser and let storage reject a revoked or expired browser session.
pub(crate) async fn exchange(state: &AppState, id: Uuid, desktop: &[u8]) -> Result<Option<String>> {
    let Some(browser) = state.desktop_logins.lock().await.redeem(id, desktop)? else {
        return Ok(None);
    };
    let token = auth::token();
    storage::auth::create_desktop_session(&state.pool, &browser, &auth::digest(&token)).await?;
    Ok(Some(token))
}

#[cfg(test)]
mod tests {
    //! Exercise the desktop proof, approval lifetime and separate session ownership.
    use super::*;

    /// A leaked browser link cannot redeem or cancel the initiating desktop's login.
    #[test]
    fn approval_is_bound_and_consumed_once() {
        let mut requests = Requests::default();
        let id = requests.start(None, vec![1]);
        assert_eq!(requests.preview(id).unwrap(), comparison_code(id));
        assert_eq!(requests.redeem(id, &[1]).unwrap(), None);
        assert!(matches!(
            requests.cancel(id, &[2]),
            Err(Error::Unauthorized)
        ));
        requests.decide(id, Some(vec![3])).unwrap();
        assert!(requests.decide(id, Some(vec![4])).is_err());
        assert!(matches!(
            requests.redeem(id, &[2]),
            Err(Error::Unauthorized)
        ));
        assert_eq!(requests.redeem(id, &[1]).unwrap(), Some(vec![3]));
        assert!(requests.redeem(id, &[1]).is_err());
    }

    /// Neither side can revive a closed request or extend the original deadline.
    #[test]
    fn closed_requests_cannot_issue_sessions() {
        let mut requests = Requests::default();
        let replaced = requests.start(None, vec![1]);
        let declined = requests.start(Some(&[1]), vec![2]);
        assert!(requests.decide(replaced, Some(vec![3])).is_err());
        requests.decide(declined, None).unwrap();
        assert!(requests.redeem(declined, &[2]).is_err());
        let cancelled = requests.start(None, vec![4]);
        requests.decide(cancelled, Some(vec![5])).unwrap();
        requests.cancel(cancelled, &[4]).unwrap();
        assert!(requests.redeem(cancelled, &[4]).is_err());
        let expired = requests.start(None, vec![6]);
        requests.0.get_mut(&expired).unwrap().expires = Instant::now();
        assert!(requests.preview(expired).is_err());
        assert!(requests.decide(expired, Some(vec![7])).is_err());
        assert!(requests.redeem(expired, &[6]).is_err());
    }

    /// A desktop cannot extend browser authorization or redeem a revoked approval.
    #[sqlx::test]
    #[ignore = "requires PostgreSQL with permission to create test databases"]
    async fn desktop_session_lifetime(pool: sqlx::PgPool) {
        let state = crate::state(
            crate::config::Config::test("http://localhost"),
            pool.clone(),
        )
        .unwrap();
        let user = storage::auth::upsert(
            &pool,
            &crate::models::identity::Identity::GitHub {
                id: 42,
                login: "learner".into(),
                name: None,
            },
        )
        .await
        .unwrap();
        let browser = auth::digest(&auth::token());
        storage::auth::create_session(&pool, user, &browser)
            .await
            .unwrap();
        sqlx::query("UPDATE swartz.auth_sessions SET created_at=now()-interval '1 hour' WHERE token_hash=$1")
            .bind(&browser).execute(&pool).await.unwrap();
        let id = state.desktop_logins.lock().await.start(None, vec![1]);
        state
            .desktop_logins
            .lock()
            .await
            .decide(id, Some(browser.clone()))
            .unwrap();
        let desktop = auth::digest(&exchange(&state, id, &[1]).await.unwrap().unwrap());
        assert_ne!(desktop, browser);
        assert_eq!(storage::auth::resolve(&pool, &desktop).await.unwrap(), user);
        assert!(matches!(
            storage::auth::authorize_link(&pool, &desktop).await,
            Err(Error::Invalid("sign_in_again"))
        ));
        let pending = state.desktop_logins.lock().await.start(None, vec![2]);
        state
            .desktop_logins
            .lock()
            .await
            .decide(pending, Some(browser.clone()))
            .unwrap();
        storage::auth::revoke(&pool, &browser).await.unwrap();
        assert!(matches!(
            exchange(&state, pending, &[2]).await,
            Err(Error::Unauthorized)
        ));
        assert_eq!(storage::auth::resolve(&pool, &desktop).await.unwrap(), user);
    }
}
