//! Verified login identities and hashed sessions share one stable workspace owner.
use crate::models::{Error, Result, identity::Identity};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Register a workspace only when the verified identity wins its first login.
pub async fn upsert(pool: &PgPool, identity: &Identity) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    let user = save_identity(&mut tx, identity, None).await?;
    tx.commit().await?;
    Ok(user)
}

/// Serialize concurrent sign-ins and links on the provider's immutable key. The deferred
/// foreign key lets the winning registration create its user without orphaning losers.
/// A conflicting link returns the existing owner without changing that account.
pub(crate) async fn save_identity(
    db: &mut PgConnection,
    identity: &Identity,
    owner: Option<Uuid>,
) -> Result<Uuid> {
    let (provider, subject, label, avatar, display) = match identity {
        Identity::Local => ("local", "personal".to_owned(), "Personal", None, "Personal"),
        Identity::GitHub { id, login, name } => (
            "github",
            id.to_string(),
            login.as_str(),
            None,
            name.as_deref()
                .filter(|n| !n.trim().is_empty())
                .unwrap_or(login),
        ),
        Identity::Google {
            subject,
            email,
            avatar_url,
        } => (
            "google",
            subject.clone(),
            email.as_str(),
            avatar_url.as_deref(),
            email.as_str(),
        ),
        Identity::Email(email) => ("email", email.clone(), email.as_str(), None, email.as_str()),
    };
    let candidate = owner.unwrap_or_else(Uuid::new_v4);
    let saved: Option<(Uuid,i64)> = sqlx::query_as(
        "INSERT INTO swartz.sign_in_identities AS i (user_id,provider,subject,label,avatar_url)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT(provider,subject) DO UPDATE SET label=excluded.label,avatar_url=excluded.avatar_url
         WHERE $6::uuid IS NULL OR i.user_id=$6 RETURNING user_id,id")
        .bind(candidate).bind(provider).bind(&subject).bind(label).bind(avatar).bind(owner)
        .fetch_optional(&mut *db).await?;
    let Some((user, id)) = saved else {
        // ON CONFLICT locked the conflicting row even though its WHERE rejected the edit.
        return Ok(sqlx::query_scalar(
            "SELECT user_id FROM swartz.sign_in_identities WHERE provider=$1 AND subject=$2",
        )
        .bind(provider)
        .bind(subject)
        .fetch_one(db)
        .await?);
    };
    if owner.is_none() && candidate == user {
        sqlx::query("INSERT INTO swartz.users(id,display_name) VALUES($1,$2)")
            .bind(user)
            .bind(display)
            .execute(db)
            .await?;
    } else if owner.is_none() && provider != "email" {
        // A secondary sign-in must not rename the workspace profile.
        sqlx::query(
            "UPDATE swartz.users SET display_name=$2 WHERE id=$1 AND $3=(
            SELECT min(id) FROM swartz.sign_in_identities WHERE user_id=$1)",
        )
        .bind(user)
        .bind(display)
        .bind(id)
        .execute(db)
        .await?;
    }
    Ok(user)
}

/// Only recent, personal sessions can link identities. A shared demo must
/// never import another user's data or gain an alternate sign-in method.
pub(crate) async fn link_owner(db: &mut PgConnection, hash: &[u8]) -> Result<Uuid> {
    let (user, recent): (Uuid, bool) = sqlx::query_as(
        "SELECT user_id,created_at > now() - interval '15 minutes'
         FROM swartz.auth_sessions s WHERE token_hash=$1 AND expires_at>now()
         AND NOT EXISTS (SELECT 1 FROM swartz.sign_in_identities i WHERE i.user_id=s.user_id
             AND i.provider='email' AND i.subject LIKE '%@review.invalid') FOR UPDATE",
    )
    .bind(hash)
    .fetch_optional(db)
    .await?
    .ok_or(Error::Unauthorized)?;
    if !recent {
        return Err(Error::Invalid("sign_in_again"));
    }
    Ok(user)
}

/// Check freshness before sending a code or redirecting to an issuer.
pub(crate) async fn authorize_link(pool: &PgPool, hash: &[u8]) -> Result<()> {
    let mut db = pool.acquire().await?;
    link_owner(&mut db, hash).await?;
    Ok(())
}

/// Store only the token digest; a session expires after thirty days.
pub async fn create_session(pool: &PgPool, user: Uuid, hash: &[u8]) -> Result<()> {
    create_session_until(pool, user, hash, None).await
}

/// PostgreSQL LEAST ignores NULL, preserving the ordinary thirty-day lifetime.
/// Desktop pairing already copies this deadline from the browser session.
pub(crate) async fn create_session_until(
    pool: &PgPool,
    user: Uuid,
    hash: &[u8],
    until: Option<chrono::DateTime<chrono::Utc>>,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.auth_sessions(token_hash,user_id,expires_at)
        VALUES($1,$2,LEAST(now()+interval '30 days',$3::timestamptz))",
    )
    .bind(hash)
    .bind(user)
    .bind(until)
    .execute(pool)
    .await?;
    Ok(())
}

/// Issue a separately revocable desktop cookie only while the approving session is live.
/// Preserve its lifetime and sign-in time so pairing cannot refresh the account-linking window.
pub(crate) async fn create_desktop_session(
    pool: &PgPool,
    browser: &[u8],
    desktop: &[u8],
) -> Result<()> {
    sqlx::query(
        "INSERT INTO swartz.auth_sessions(token_hash, user_id, created_at, expires_at)
         SELECT $2, user_id, created_at, expires_at FROM swartz.auth_sessions
         WHERE token_hash=$1 AND expires_at>now() RETURNING user_id",
    )
    .bind(browser)
    .bind(desktop)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::Unauthorized)?;
    Ok(())
}

/// Resolve unexpired credentials, rejecting revoked sessions.
pub async fn resolve(pool: &PgPool, hash: &[u8]) -> Result<Uuid> {
    sqlx::query_scalar(
        "SELECT user_id FROM swartz.auth_sessions WHERE token_hash=$1 AND expires_at>now()",
    )
    .bind(hash)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::Unauthorized)
}
/// Revoke the caller's current session without touching model connections.
pub async fn revoke(pool: &PgPool, hash: &[u8]) -> Result<()> {
    sqlx::query("DELETE FROM swartz.auth_sessions WHERE token_hash=$1")
        .bind(hash)
        .execute(pool)
        .await?;
    Ok(())
}
/// Only the owner receives linked addresses and the photo URL, never the token or Google subject.
pub async fn user(pool: &PgPool, user: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('id',u.id,'displayName',u.display_name,
        'inboxUnread',(SELECT count(*) FROM swartz.inbox_items(u.id) WHERE unread),
        'reading',jsonb_build_object('themedDiagrams',u.themed_diagrams,'textbookIdleMinutes',u.textbook_idle_minutes),
        'login',(array_agg(i.label ORDER BY i.id))[1],
        'githubLogin',(array_agg(i.label ORDER BY i.id) FILTER (WHERE i.provider='github'))[1],
        'googleAvatarUrl',(array_agg(i.avatar_url ORDER BY i.id) FILTER (WHERE i.avatar_url IS NOT NULL))[1],
        'identities',jsonb_agg(jsonb_build_object('provider',i.provider,'label',i.label) ORDER BY i.id))
        FROM swartz.users u JOIN swartz.sign_in_identities i ON u.id=i.user_id WHERE u.id=$1 GROUP BY u.id",
    )
    .bind(user)
    .fetch_one(pool)
    .await?)
}

#[cfg(test)]
mod tests {
    //! Exercise account ownership, identity conflicts and explicit linking in PostgreSQL.
    use super::*;
    use crate::services::auth::{self, Completion, link};

    /// A matching mailbox does not merge logins. Only the original session may link an unused method.
    #[sqlx::test]
    #[ignore = "requires PostgreSQL with permission to create test databases"]
    async fn identity_ownership(pool: PgPool) {
        let state = crate::state(
            crate::config::Config::test("http://localhost"),
            pool.clone(),
        )
        .unwrap();
        let github = Identity::GitHub {
            id: 1,
            login: "original".into(),
            name: None,
        };
        let original = upsert(&pool, &github).await.unwrap();
        let google = |subject: &str| Identity::Google {
            subject: subject.into(),
            email: "same@example.org".into(),
            avatar_url: Some("https://lh3.googleusercontent.com/a/photo".into()),
        };
        let mailbox = || Identity::Email("same@example.org".into());
        let a = upsert(&pool, &google("alpha")).await.unwrap();
        let b = upsert(&pool, &mailbox()).await.unwrap();
        assert_ne!(a, b);
        assert_ne!(original, a);
        assert_ne!(original, b);
        let session = auth::digest("original browser");
        create_session(&pool, original, &session).await.unwrap();
        assert!(matches!(
            link(&pool, &session, &mailbox()).await,
            Ok(Completion::MergeRequired)
        ));
        assert!(matches!(
            link(&pool, &session, &google("alpha")).await,
            Ok(Completion::MergeRequired)
        ));
        assert!(user(&pool, original).await.unwrap()["googleAvatarUrl"].is_null());
        let other = || Identity::Email("owner@example.org".into());
        assert!(
            auth::complete(
                &state,
                other(),
                Some(session.clone()),
                Some(auth::digest("other browser"))
            )
            .await
            .is_err()
        );
        assert_eq!(
            user(&pool, original).await.unwrap()["identities"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(matches!(
            auth::complete(
                &state,
                other(),
                Some(session.clone()),
                Some(session.clone())
            )
            .await
            .unwrap(),
            Completion::Linked
        ));
        link(&pool, &session, &google("linked")).await.unwrap();
        assert_eq!(
            user(&pool, original).await.unwrap()["googleAvatarUrl"],
            "https://lh3.googleusercontent.com/a/photo"
        );
        assert_eq!(upsert(&pool, &google("linked")).await.unwrap(), original);
        assert_eq!(upsert(&pool, &other()).await.unwrap(), original);
        assert_eq!(upsert(&pool, &github).await.unwrap(), original);
        let second = google("second-subject");
        link(&pool, &session, &second).await.unwrap();
        link(&pool, &session, &second).await.unwrap();
        for identity in [google("linked"), second] {
            let Completion::SignedIn(token) =
                auth::complete(&state, identity, None, None).await.unwrap()
            else {
                panic!("Expected a fresh session");
            };
            assert_eq!(
                resolve(&pool, &auth::digest(&token)).await.unwrap(),
                original
            );
        }
        let another = Identity::Email("another@example.org".into());
        link(&pool, &session, &another).await.unwrap();
        assert_eq!(upsert(&pool, &another).await.unwrap(), original);
        let extra = Identity::GitHub {
            id: 2,
            login: "extra".into(),
            name: None,
        };
        link(&pool, &session, &extra).await.unwrap();
        assert_eq!(upsert(&pool, &extra).await.unwrap(), original);
        revoke(&pool, &session).await.unwrap();
        assert!(matches!(
            link(&pool, &session, &other()).await,
            Err(Error::Unauthorized)
        ));
        let profile = user(&pool, original).await.unwrap();
        assert_eq!(profile["githubLogin"], "original");
        assert_eq!(profile["identities"][1]["label"], "owner@example.org");
        assert_eq!(profile["identities"][2]["label"], "same@example.org");
        assert_eq!(profile["identities"].as_array().unwrap().len(), 6);
        assert_eq!(profile["displayName"], "original");
        assert_eq!(
            profile["googleAvatarUrl"],
            "https://lh3.googleusercontent.com/a/photo"
        );
        assert!(!profile.to_string().contains("linked"));
    }

    /// Concurrent first sign-ins must leave one owner and no unused user row.
    #[sqlx::test]
    #[ignore = "requires PostgreSQL with permission to create test databases"]
    async fn concurrent_registration(pool: PgPool) {
        let identity = Identity::GitHub {
            id: 1234,
            login: "reader".into(),
            name: None,
        };
        let (a, b) = tokio::join!(upsert(&pool, &identity), upsert(&pool, &identity));
        assert_eq!(a.unwrap(), b.unwrap());
        let owners: i64 = sqlx::query_scalar("SELECT count(*) FROM swartz.users")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(owners, 1);
    }

    /// Signing in again updates the photo on the same account, including removal by Google.
    #[sqlx::test]
    #[ignore = "requires PostgreSQL with permission to create test databases"]
    async fn google_avatar_refresh(pool: PgPool) {
        let google = |picture: Option<&str>| Identity::Google {
            subject: "stable-subject".into(),
            email: "owner@example.org".into(),
            avatar_url: picture.map(str::to_owned),
        };
        let first = "https://lh3.googleusercontent.com/a/first";
        let second = "https://lh3.googleusercontent.com/a/second";
        let id = upsert(&pool, &google(Some(first))).await.unwrap();
        assert_eq!(user(&pool, id).await.unwrap()["googleAvatarUrl"], first);
        for picture in [Some(second), None, Some(first)] {
            assert_eq!(upsert(&pool, &google(picture)).await.unwrap(), id);
            let account = user(&pool, id).await.unwrap();
            assert_eq!(account["googleAvatarUrl"], serde_json::json!(picture));
            assert_eq!(account["displayName"], "owner@example.org");
            assert!(!account.to_string().contains("stable-subject"));
        }
    }
}
