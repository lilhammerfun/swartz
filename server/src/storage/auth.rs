//! Stable sign-in identities and hashed application sessions. Unique columns protect
//! concurrent first logins; an authenticated link can only fill a missing method.
use crate::models::{Error, Result, identity::Identity};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Resolve exactly one namespace. A Google profile email never authorizes a code login.
/// First-time registrations and sign-ins race safely on the provider's unique key.
pub async fn upsert(pool: &PgPool, identity: &Identity) -> Result<Uuid> {
    let id = Uuid::new_v4();
    Ok(match identity {
        Identity::GitHub { id: github_id, login, name } => sqlx::query_scalar(
            "INSERT INTO swartz.users(id,github_user_id,github_login,display_name) VALUES($1,$2,$3,$4)
             ON CONFLICT(github_user_id) DO UPDATE SET github_login=excluded.github_login,
             display_name=excluded.display_name RETURNING id")
            .bind(id).bind(github_id).bind(login).bind(name.as_deref().filter(|s| !s.trim().is_empty()).unwrap_or(login))
            .fetch_one(pool).await?,
        // Replace the URL even when it is absent so a removed photo does not linger.
        Identity::Google { subject, email, avatar_url } => sqlx::query_scalar(
            "INSERT INTO swartz.users(id,google_subject,google_email,display_name,google_avatar_url)
             VALUES($1,$2,$3,$3,$4)
             ON CONFLICT(google_subject) DO UPDATE SET google_email=excluded.google_email,
             google_avatar_url=excluded.google_avatar_url,
             display_name=CASE WHEN users.display_name=users.google_email THEN excluded.google_email
                               ELSE users.display_name END RETURNING id")
            .bind(id).bind(subject).bind(email).bind(avatar_url).fetch_one(pool).await?,
        Identity::Email(email) => sqlx::query_scalar(
            "INSERT INTO swartz.users(id,email,display_name) VALUES($1,$2,$2)
             ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id")
            .bind(id).bind(email).fetch_one(pool).await?,
    })
}

/// Require a recent sign-in before adding another credential to a long-lived browser session.
pub(crate) async fn authorize_link(pool: &PgPool, hash: &[u8]) -> Result<()> {
    let recent: bool = sqlx::query_scalar(
        "SELECT created_at > now() - interval '15 minutes'
        FROM swartz.auth_sessions WHERE token_hash=$1 AND expires_at>now()",
    )
    .bind(hash)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::Unauthorized)?;
    if !recent {
        return Err(Error::Invalid("sign_in_again"));
    }
    Ok(())
}

/// Recheck and lock the initiating session at completion. Revocation cannot race an
/// identity transfer, and an existing method cannot be silently replaced or moved.
pub(crate) async fn link(pool: &PgPool, hash: &[u8], identity: &Identity) -> Result<()> {
    let mut tx = pool.begin().await?;
    let user: Uuid = sqlx::query_scalar(
        "SELECT user_id FROM swartz.auth_sessions
        WHERE token_hash=$1 AND expires_at>now() FOR UPDATE",
    )
    .bind(hash)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::Unauthorized)?;
    let query = match identity {
        Identity::GitHub { id, login, .. } => sqlx::query(
            "UPDATE swartz.users SET github_user_id=$2,github_login=$3
             WHERE id=$1 AND (github_user_id IS NULL OR github_user_id=$2)",
        )
        .bind(user)
        .bind(id)
        .bind(login),
        Identity::Google {
            subject,
            email,
            avatar_url,
        } => sqlx::query(
            "UPDATE swartz.users SET google_subject=$2,google_email=$3,google_avatar_url=$4
             WHERE id=$1 AND (google_subject IS NULL OR google_subject=$2)",
        )
        .bind(user)
        .bind(subject)
        .bind(email)
        .bind(avatar_url),
        Identity::Email(email) => sqlx::query(
            "UPDATE swartz.users SET email=$2 WHERE id=$1 AND (email IS NULL OR email=$2)",
        )
        .bind(user)
        .bind(email),
    };
    match query.execute(&mut *tx).await {
        Ok(done) if done.rows_affected() == 1 => {
            tx.commit().await?;
            Ok(())
        }
        Ok(_) => Err(Error::Conflict("identity_in_use")),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            Err(Error::Conflict("identity_in_use"))
        }
        Err(error) => Err(error.into()),
    }
}

/// Store only the token digest; a session expires after thirty days.
pub async fn create_session(pool: &PgPool, user: Uuid, hash: &[u8]) -> Result<()> {
    sqlx::query("INSERT INTO swartz.auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')")
        .bind(hash).bind(user).execute(pool).await?;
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
        "SELECT jsonb_build_object('id',id,
        'login',coalesce(github_login,email,google_email), 'githubLogin',github_login,
        'email',email,'googleEmail',google_email,'googleAvatarUrl',google_avatar_url,
        'displayName',display_name)
        FROM swartz.users WHERE id=$1",
    )
    .bind(user)
    .fetch_one(pool)
    .await?)
}

#[cfg(test)]
mod tests {
    //! Exercise account ownership, identity conflicts and explicit linking in PostgreSQL.
    use super::*;
    use crate::services::auth::{self, Completion};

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
            Err(Error::Conflict("identity_in_use"))
        ));
        assert!(matches!(
            link(&pool, &session, &google("alpha")).await,
            Err(Error::Conflict("identity_in_use"))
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
        assert!(user(&pool, original).await.unwrap()["email"].is_null());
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
        assert!(link(&pool, &session, &google("replacement")).await.is_err());
        revoke(&pool, &session).await.unwrap();
        assert!(matches!(
            link(&pool, &session, &other()).await,
            Err(Error::Unauthorized)
        ));
        let profile = user(&pool, original).await.unwrap();
        assert_eq!(profile["githubLogin"], "original");
        assert_eq!(profile["email"], "owner@example.org");
        assert_eq!(profile["googleEmail"], "same@example.org");
        assert_eq!(
            profile["googleAvatarUrl"],
            "https://lh3.googleusercontent.com/a/photo"
        );
        assert!(!profile.to_string().contains("linked"));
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
