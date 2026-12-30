//! Store voluntary community identities, private follows and study group membership.
//! Queries expose only chosen bylines. Authentication and personal study data stay
//! outside the community projections, including when a reader is signed in.
pub(crate) mod topics;

use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Transfer community ownership inside the account merge transaction. Keep a lone
/// byline intact. With two bylines the reviewed retained name takes authorship
/// and an existing membership takes precedence over an outstanding invitation.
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
            "UPDATE swartz.study_groups SET owner_id=$1 WHERE owner_id=$2",
            "UPDATE swartz.community_topics SET author_id=$1 WHERE author_id=$2",
            "UPDATE swartz.community_replies SET author_id=$1 WHERE author_id=$2",
            "UPDATE swartz.community_summaries SET editor_id=$1 WHERE editor_id=$2",
            "WITH moved AS (DELETE FROM swartz.group_members WHERE profile_id=$2 RETURNING *)
             INSERT INTO swartz.group_members AS m(id,group_id,profile_id,joined_at,created_at)
             SELECT id,group_id,$1,joined_at,created_at FROM moved
             ON CONFLICT (group_id,profile_id) DO UPDATE SET joined_at=least(m.joined_at,excluded.joined_at)",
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
    .execute(db)
    .await?;
    Ok(())
}

/// Resolve a byline from a session, never from a submitted author ID. Hold it
/// through the write so an account merge cannot change the attribution midway.
pub(super) async fn author(db: &mut PgConnection, user: Uuid) -> Result<Uuid> {
    sqlx::query_scalar("SELECT id FROM swartz.community_profiles WHERE user_id=$1 FOR SHARE")
        .bind(user)
        .fetch_optional(db)
        .await?
        .ok_or(Error::Invalid("profile_required"))
}

/// Only joined groups appear in navigation or as publication destinations.
/// The account inbox handles outstanding invitations.
pub(crate) async fn mine(pool: &PgPool, user: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object(
          'profile', (SELECT jsonb_build_object('id',id,'name',name,'bio',bio)
                      FROM swartz.community_profiles WHERE user_id=$1),
          'following', ARRAY(SELECT jsonb_build_object('id',p.id,'name',p.name)
                      FROM swartz.community_follows f JOIN swartz.community_profiles p ON p.id=f.profile_id
                      WHERE f.user_id=$1 ORDER BY p.name,p.id),
          'groups', ARRAY(SELECT jsonb_build_object('id',g.id,'name',g.name,'private',g.private,
                                  'ownerId',g.owner_id)
                      FROM swartz.group_members m JOIN swartz.study_groups g ON g.id=m.group_id
                      JOIN swartz.community_profiles p ON p.id=m.profile_id
                      WHERE p.user_id=$1 AND m.joined_at IS NOT NULL ORDER BY g.name,g.id))"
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

/// Search learner-supplied public fields by literal substring, including non-Latin terms.
pub(crate) async fn people(pool: &PgPool, q: &str, offset: u32, limit: i64) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'name',name,'bio',bio)
         FROM swartz.community_profiles WHERE strpos(lower(name),lower($1))>0
            OR strpos(lower(bio),lower($1))>0
         ORDER BY created_at DESC,id LIMIT $2 OFFSET $3",
    )
    .bind(q)
    .bind(limit)
    .bind(i64::from(offset))
    .fetch_all(pool)
    .await?)
}

/// A profile lists public memberships only. Private groups never surface through people search.
pub(crate) async fn person(pool: &PgPool, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object('id',p.id,'name',p.name,'bio',p.bio,
            'groups',ARRAY(SELECT jsonb_build_object('id',g.id,'name',g.name)
                FROM swartz.group_members m JOIN swartz.study_groups g ON g.id=m.group_id
                WHERE m.profile_id=p.id AND m.joined_at IS NOT NULL AND NOT g.private ORDER BY g.name,g.id))
         FROM swartz.community_profiles p WHERE p.id=$1"
    ).bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)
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

/// Discover public groups. Private groups reach the sidebar only after joining.
pub(crate) async fn groups(pool: &PgPool, q: &str, offset: u32, limit: i64) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('id',g.id,'name',g.name,'description',g.description,
            'ownerId',g.owner_id,'private',g.private,
            'memberCount',(SELECT count(*) FROM swartz.group_members WHERE group_id=g.id AND joined_at IS NOT NULL))
         FROM swartz.study_groups g WHERE NOT g.private AND
             (strpos(lower(g.name),lower($1))>0 OR strpos(lower(g.description),lower($1))>0)
         ORDER BY g.created_at DESC,g.id LIMIT $2 OFFSET $3"
    ).bind(q).bind(limit).bind(i64::from(offset)).fetch_all(pool).await?)
}

/// Create the group and join its founder atomically. Visibility is fixed for existing discussions.
pub(crate) async fn create_group(
    pool: &PgPool,
    user: Uuid,
    name: &str,
    description: &str,
    private: bool,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    let owner = author(&mut tx, user).await?;
    let group = sqlx::query_scalar(
        "WITH created AS (INSERT INTO swartz.study_groups(owner_id,name,description,private)
         VALUES($1,$2,$3,$4) RETURNING id)
         INSERT INTO swartz.group_members(group_id,profile_id,joined_at) SELECT id,$1,now() FROM created
         RETURNING group_id"
    ).bind(owner).bind(name).bind(description).bind(private).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok(group)
}

/// Return the roster within the group's audience. Only the founder sees outstanding invitations.
pub(crate) async fn group(pool: &PgPool, viewer: Option<Uuid>, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object('id',g.id,'name',g.name,'description',g.description,
            'private',g.private,'ownerId',g.owner_id,
            'members', ARRAY(SELECT jsonb_build_object('id',p.id,'name',p.name,'invited',m.joined_at IS NULL)
                FROM swartz.group_members m JOIN swartz.community_profiles p ON p.id=m.profile_id
                WHERE m.group_id=g.id AND (m.joined_at IS NOT NULL OR owner.user_id=$1)
                ORDER BY m.joined_at,p.id))
         FROM swartz.readable_groups($1) g JOIN swartz.community_profiles owner ON owner.id=g.owner_id
         WHERE g.id=$2"
    ).bind(viewer).bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)
}

/// Public membership is immediate. Private offers are addressed by invitation ID.
pub(crate) async fn join(pool: &PgPool, user: Uuid, group: Uuid) -> Result<()> {
    let mut tx = pool.begin().await?;
    let member = author(&mut tx, user).await?;
    sqlx::query_scalar::<_, bool>(
        "WITH target AS (
             SELECT id FROM swartz.study_groups WHERE id=$1 AND NOT private
         ), joined AS (
             INSERT INTO swartz.group_members(group_id,profile_id,joined_at)
             SELECT id,$2,now() FROM target ON CONFLICT DO NOTHING
         ) SELECT true FROM target",
    )
    .bind(group)
    .bind(member)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    tx.commit().await?;
    Ok(())
}

/// Only the recipient can decide a pending invitation. A stale tab cannot remove
/// an active membership or act on a subsequent invitation to the same group.
pub(crate) async fn decide_invitation(
    pool: &PgPool,
    user: Uuid,
    invitation: Uuid,
    accept: bool,
) -> Result<()> {
    let statement = if accept {
        "UPDATE swartz.group_members m SET joined_at=now() FROM swartz.community_profiles p
         WHERE m.id=$1 AND m.joined_at IS NULL AND p.id=m.profile_id AND p.user_id=$2"
    } else {
        "DELETE FROM swartz.group_members m USING swartz.community_profiles p
         WHERE m.id=$1 AND m.joined_at IS NULL AND p.id=m.profile_id AND p.user_id=$2"
    };
    if sqlx::query(statement)
        .bind(invitation)
        .bind(user)
        .execute(pool)
        .await?
        .rows_affected()
        == 0
    {
        return Err(Error::NotFound);
    }
    Ok(())
}

/// Only a private group's founder can offer access. Repeated invitations preserve existing membership.
pub(crate) async fn invite(pool: &PgPool, user: Uuid, group: Uuid, profile: Uuid) -> Result<()> {
    sqlx::query_scalar::<_,bool>(
        "WITH target AS (
             SELECT g.id FROM swartz.study_groups g JOIN swartz.community_profiles owner ON owner.id=g.owner_id
             WHERE g.id=$1 AND g.private AND owner.user_id=$2
               AND EXISTS (SELECT FROM swartz.community_profiles WHERE id=$3)
         ), invited AS (
             INSERT INTO swartz.group_members(group_id,profile_id) SELECT id,$3 FROM target ON CONFLICT DO NOTHING
         ) SELECT true FROM target"
    ).bind(group).bind(user).bind(profile).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// A member can leave a group. A founder can revoke invitations or access
/// to a private group, but cannot remove the group's sole owner.
pub(crate) async fn remove_member(
    pool: &PgPool,
    user: Uuid,
    group: Uuid,
    profile: Uuid,
) -> Result<()> {
    sqlx::query_scalar::<_,bool>(
        "DELETE FROM swartz.group_members m USING swartz.study_groups g, swartz.community_profiles actor
         WHERE m.group_id=$1 AND m.profile_id=$2 AND actor.user_id=$3 AND g.id=m.group_id
           AND m.profile_id<>g.owner_id AND ((actor.id=m.profile_id AND m.joined_at IS NOT NULL) OR (g.private AND actor.id=g.owner_id))
         RETURNING true"
    ).bind(group).bind(profile).bind(user).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}
