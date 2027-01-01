//! Store voluntary public bylines and private subscriptions. Never expose
//! sign-in identifiers or fall back to the account's private profile.
pub(crate) mod shares;
pub(crate) mod snapshots;

use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Merge public bylines under the existing account locks. Resolve duplicate
/// private reactions before deleting the source identity.
pub(super) async fn transfer(db: &mut PgConnection, current: Uuid, source: Uuid) -> Result<()> {
    let pair: Option<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT a.id,b.id FROM swartz.community_profiles a,swartz.community_profiles b
         WHERE a.user_id=$1 AND b.user_id=$2",
    )
    .bind(current)
    .bind(source)
    .fetch_optional(&mut *db)
    .await?;
    if let Some((keep, old)) = pair {
        for statement in [
            "UPDATE swartz.community_shares SET author_id=$1 WHERE author_id=$2",
            "UPDATE swartz.community_comments SET author_id=$1 WHERE author_id=$2",
            "WITH moved AS (DELETE FROM swartz.community_follows WHERE profile_id=$2 RETURNING user_id)
             INSERT INTO swartz.community_follows SELECT user_id,$1 FROM moved ON CONFLICT DO NOTHING",
        ] {
            sqlx::query(statement).bind(keep).bind(old).execute(&mut *db).await?;
        }
        sqlx::query("DELETE FROM swartz.community_profiles WHERE id=$1")
            .bind(old)
            .execute(&mut *db)
            .await?;
    } else {
        sqlx::query("UPDATE swartz.community_profiles SET user_id=$1 WHERE user_id=$2")
            .bind(current)
            .bind(source)
            .execute(&mut *db)
            .await?;
    }
    sqlx::query(
        "WITH moved AS (DELETE FROM swartz.community_follows WHERE user_id=$2 RETURNING profile_id)
         INSERT INTO swartz.community_follows SELECT $1,profile_id FROM moved ON CONFLICT DO NOTHING"
    ).bind(current).bind(source).execute(&mut *db).await?;
    sqlx::query(
        "DELETE FROM swartz.community_follows f USING swartz.community_profiles p
         WHERE f.user_id=$1 AND p.user_id=$1 AND f.profile_id=p.id",
    )
    .bind(current)
    .execute(&mut *db)
    .await?;
    for statement in [
        "WITH moved AS (DELETE FROM swartz.favorites WHERE reader_id=$2 RETURNING id,share_id,created_at)
         INSERT INTO swartz.favorites(id,share_id,reader_id,created_at)
         SELECT id,share_id,$1,created_at FROM moved ON CONFLICT DO NOTHING",
        "WITH moved AS (DELETE FROM swartz.community_likes WHERE user_id=$2 RETURNING id,share_id,created_at)
         INSERT INTO swartz.community_likes(id,share_id,user_id,created_at)
         SELECT id,share_id,$1,created_at FROM moved ON CONFLICT DO NOTHING",
    ] {
        sqlx::query(statement).bind(current).bind(source).execute(&mut *db).await?;
    }
    Ok(())
}

/// Resolve a byline from a session, never from a submitted author ID. Hold it
/// through the write so an account merge cannot change the attribution midway.
async fn author(db: &mut PgConnection, user: Uuid) -> Result<Uuid> {
    sqlx::query_scalar("SELECT id FROM swartz.community_profiles WHERE user_id=$1 FOR SHARE")
        .bind(user)
        .fetch_optional(db)
        .await?
        .ok_or(Error::Invalid("profile_required"))
}

/// The signed-in reader's profile and subscriptions are only used for
/// contribution prompts and the member navigation.
pub(crate) async fn mine(pool: &PgPool, user: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object(
          'profile', (SELECT jsonb_build_object('id',id,'name',name,'bio',bio)
                      FROM swartz.community_profiles WHERE user_id=$1),
          'following', ARRAY(SELECT jsonb_build_object('id',p.id,'name',p.name)
                      FROM swartz.community_follows f JOIN swartz.community_profiles p ON p.id=f.profile_id
                      WHERE f.user_id=$1 ORDER BY p.name,p.id))"
    ).bind(user).fetch_one(pool).await?)
}

/// Create or edit a public identity without copying the login display name or learning profile.
pub(crate) async fn save_profile(pool: &PgPool, user: Uuid, name: &str, bio: &str) -> Result<Uuid> {
    Ok(sqlx::query_scalar(
        "INSERT INTO swartz.community_profiles(user_id,name,bio) VALUES($1,$2,$3)
         ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,bio=excluded.bio RETURNING id",
    )
    .bind(user)
    .bind(name)
    .bind(bio)
    .fetch_one(pool)
    .await?)
}

/// Only the opt-in identity is visible on the author's public page.
pub(crate) async fn person(pool: &PgPool, id: Uuid) -> Result<Value> {
    sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name,'bio',bio) FROM swartz.community_profiles WHERE id=$1")
        .bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)
}

/// Follow an existing public author once, or remove only the current viewer's subscription.
pub(crate) async fn follow(pool: &PgPool, user: Uuid, id: Uuid, enabled: bool) -> Result<()> {
    if enabled {
        sqlx::query_scalar::<_,bool>(
            "WITH target AS (SELECT id FROM swartz.community_profiles WHERE id=$2 AND user_id<>$1),
             saved AS (INSERT INTO swartz.community_follows SELECT $1,id FROM target ON CONFLICT DO NOTHING)
             SELECT true FROM target"
        ).bind(user).bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    } else {
        sqlx::query("DELETE FROM swartz.community_follows WHERE user_id=$1 AND profile_id=$2")
            .bind(user)
            .bind(id)
            .execute(pool)
            .await?;
    }
    Ok(())
}
