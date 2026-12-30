//! Read and write community discussions, their follow-up branches and shared explanations.
//! Private projects and account notes are never dereferenced when publishing or reading.
use super::author;
use crate::models::{Error, Result, conversation::markdown_preview};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Narrow a topic listing to one group, a public byline, or the reader's subscriptions.
#[derive(Default)]
pub(crate) struct Filter {
    /// Optional group to browse, including a private group when joined.
    pub group: Option<Uuid>,
    /// Profile pages list public contributions only.
    pub person: Option<Uuid>,
    /// Require a private subscription to the author.
    pub following: bool,
    /// Restrict the list to discussions with a published explanation.
    pub explained: bool,
}

/// The discussion list identifies the original post. The explanations list
/// instead shows the latest revision's editor, time and text. Private discussions
/// are confined to the chosen group, even for members browsing public profiles.
pub(crate) async fn list(
    pool: &PgPool,
    user: Option<Uuid>,
    filter: Filter,
    q: &str,
    offset: u32,
    limit: i64,
) -> Result<Vec<Value>> {
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',t.id,'title',t.title,
             'preview',left(CASE WHEN $5 THEN s.markdown ELSE t.markdown END,512),
             'createdAt',CASE WHEN $5 THEN s.created_at ELSE t.created_at END,
             'author',jsonb_build_object('id',p.id,'name',p.name),
             'group',CASE WHEN g.id IS NOT NULL THEN jsonb_build_object('id',g.id,'name',g.name,'private',g.private) END,
             'replies',(SELECT count(*) FROM swartz.community_replies WHERE topic_id=t.id AND markdown IS NOT NULL),
             'version',s.version)
         FROM swartz.readable_topics($1) t
         LEFT JOIN swartz.study_groups g ON g.id=t.group_id
         LEFT JOIN LATERAL (SELECT version,markdown,editor_id,created_at FROM swartz.community_summaries
                            WHERE topic_id=t.id ORDER BY version DESC LIMIT 1) s ON true
         JOIN swartz.community_profiles p ON p.id=CASE WHEN $5 THEN s.editor_id ELSE t.author_id END
         WHERE t.markdown IS NOT NULL AND
           (CASE WHEN $2::uuid IS NULL THEN NOT coalesce(g.private,false) ELSE t.group_id=$2 END)
           AND ($3::uuid IS NULL OR t.author_id=$3)
           AND (NOT $4 OR EXISTS(SELECT FROM swartz.community_follows f WHERE f.user_id=$1 AND f.profile_id=p.id))
           AND (NOT $5 OR s.version IS NOT NULL)
           AND ($6='' OR strpos(lower(t.title),lower($6))>0
                OR strpos(lower(CASE WHEN $5 THEN s.markdown ELSE t.markdown END),lower($6))>0)
         ORDER BY CASE WHEN $5 THEN s.created_at ELSE t.created_at END DESC,t.id LIMIT $7 OFFSET $8"
    ).bind(user).bind(filter.group).bind(filter.person).bind(filter.following).bind(filter.explained)
      .bind(q).bind(limit).bind(i64::from(offset)).fetch_all(pool).await?;
    for row in &mut rows {
        if let Some(markdown) = row["preview"].as_str() {
            row["preview"] = Value::String(markdown_preview(markdown, 240));
        }
    }
    Ok(rows)
}

/// Load the original, an optional specific revision, and replies in one database
/// snapshot. Incoming links are scoped independently, so citing a public post
/// inside a private group cannot disclose that group or its conversation.
pub(crate) async fn read(
    pool: &PgPool,
    viewer: Option<Uuid>,
    id: Uuid,
    version: Option<i32>,
) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object('id',t.id,'title',t.title,'markdown',t.markdown,'createdAt',t.created_at,
            'author',jsonb_build_object('id',p.id,'name',p.name),
            'group',CASE WHEN g.id IS NOT NULL THEN jsonb_build_object('id',g.id,'name',g.name,
                     'private',g.private,'ownerId',g.owner_id) END,
            'source',(SELECT jsonb_build_object('id',s.id,'title',s.title)
                      FROM swartz.readable_topics($1) s WHERE s.id=t.source_id),
            'links',ARRAY(SELECT jsonb_build_object('id',l.id,'title',l.title,'private',coalesce(lg.private,false))
                      FROM swartz.readable_topics($1) l LEFT JOIN swartz.study_groups lg ON lg.id=l.group_id
                      WHERE l.source_id=t.id AND l.markdown IS NOT NULL ORDER BY l.created_at,l.id),
            'summary',(SELECT jsonb_build_object('version',s.version,'markdown',s.markdown)
                      FROM swartz.community_summaries s WHERE s.topic_id=t.id AND ($3::int IS NULL OR s.version=$3)
                      ORDER BY s.version DESC LIMIT 1),
            'history',ARRAY(SELECT jsonb_build_object('version',s.version,'createdAt',s.created_at,
                          'author',jsonb_build_object('id',e.id,'name',e.name))
                      FROM swartz.community_summaries s JOIN swartz.community_profiles e ON e.id=s.editor_id
                      WHERE s.topic_id=t.id ORDER BY s.version DESC),
            'replies',ARRAY(SELECT jsonb_build_object('id',r.id,'parentId',r.parent_id,'markdown',r.markdown,
                          'createdAt',r.created_at,'quote',r.quote,'author',jsonb_build_object('id',a.id,'name',a.name))
                      FROM swartz.community_replies r JOIN swartz.community_profiles a ON a.id=r.author_id
                      WHERE r.topic_id=t.id ORDER BY r.created_at,r.id))
         FROM swartz.readable_topics($1) t JOIN swartz.community_profiles p ON p.id=t.author_id
         LEFT JOIN swartz.study_groups g ON g.id=t.group_id WHERE t.id=$2"
    ).bind(viewer).bind(id).bind(version).fetch_optional(pool).await?.ok_or(Error::NotFound)
}

/// Anyone with a byline can contribute to personal posts. Group writes also
/// lock a live membership until commit, including for the original author.
async fn require_membership(
    db: &mut PgConnection,
    profile: Uuid,
    group: Option<Uuid>,
) -> Result<()> {
    if let Some(group) = group {
        sqlx::query_scalar::<_,bool>(
            "SELECT true FROM swartz.group_members WHERE group_id=$1 AND profile_id=$2 AND joined_at IS NOT NULL FOR SHARE"
        ).bind(group).bind(profile).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    }
    Ok(())
}

/// Publish a standalone snapshot, optionally as a continuation. Private sources
/// can only be connected within the very same group.
pub(crate) async fn publish(
    pool: &PgPool,
    user: Uuid,
    group: Option<Uuid>,
    source: Option<Uuid>,
    title: &str,
    markdown: &str,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    let profile = author(&mut tx, user).await?;
    require_membership(&mut tx, profile, group).await?;
    if let Some(source) = source {
        sqlx::query_scalar::<_,bool>(
            "SELECT true FROM swartz.community_topics t LEFT JOIN swartz.study_groups g ON g.id=t.group_id
             WHERE t.id=$1 AND t.markdown IS NOT NULL AND (NOT coalesce(g.private,false) OR t.group_id=$2)
             FOR SHARE OF t"
        ).bind(source).bind(group).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    }
    let id = sqlx::query_scalar(
        "INSERT INTO swartz.community_topics(author_id,group_id,source_id,title,markdown)
         VALUES($1,$2,$3,$4,$5) RETURNING id",
    )
    .bind(profile)
    .bind(group)
    .bind(source)
    .bind(title)
    .bind(markdown)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(id)
}

/// Lock the live root before a reply or revision. This also serializes editors
/// with withdrawal and keeps the expected revision check inside the same transaction.
async fn discussion(
    db: &mut PgConnection,
    profile: Uuid,
    id: Uuid,
) -> Result<(Uuid, Option<Uuid>)> {
    let (owner,group) = sqlx::query_as::<_,(Uuid,Option<Uuid>)>(
        "SELECT author_id,group_id FROM swartz.community_topics WHERE id=$1 AND markdown IS NOT NULL FOR UPDATE"
    ).bind(id).fetch_optional(&mut *db).await?.ok_or(Error::NotFound)?;
    require_membership(db, profile, group).await?;
    Ok((owner, group))
}

/// Append to a root or a live reply. Preserve the selected passage across
/// subsequent replies without giving a branch a separate audience.
pub(crate) async fn reply(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    parent: Option<Uuid>,
    quote: Option<&str>,
    markdown: &str,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    let profile = author(&mut tx, user).await?;
    discussion(&mut tx, profile, id).await?;
    if let Some(parent) = parent {
        sqlx::query_scalar::<_,bool>(
            "SELECT true FROM swartz.community_replies WHERE topic_id=$1 AND id=$2 AND markdown IS NOT NULL FOR SHARE"
        ).bind(id).bind(parent).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    }
    let reply = sqlx::query_scalar(
        "INSERT INTO swartz.community_replies(topic_id,author_id,parent_id,quote,markdown)
         VALUES($1,$2,$3,$4,$5) RETURNING id",
    )
    .bind(id)
    .bind(profile)
    .bind(parent)
    .bind(quote)
    .bind(markdown)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(reply)
}

/// The topic author and group founder can publish the distilled explanation.
/// Other contributors retain their attributed replies and can publish linked alternatives.
pub(crate) async fn summarize(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    version: i32,
    markdown: &str,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    let editor = author(&mut tx, user).await?;
    let (owner, group) = discussion(&mut tx, editor, id).await?;
    if editor != owner {
        sqlx::query_scalar::<_, bool>(
            "SELECT true FROM swartz.study_groups WHERE id=$1 AND owner_id=$2",
        )
        .bind(group)
        .bind(editor)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
    }
    let current: i32 = sqlx::query_scalar(
        "SELECT coalesce(max(version),0) FROM swartz.community_summaries WHERE topic_id=$1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if current != version {
        return Err(Error::Conflict("explanation_changed"));
    }
    sqlx::query(
        "INSERT INTO swartz.community_summaries(topic_id,version,editor_id,markdown) VALUES($1,$2,$3,$4)"
    ).bind(id).bind(current+1).bind(editor).bind(markdown).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Retire only the author's own text and immediate quotations, preserving other
/// learners' replies. Authors may withdraw their work even after leaving a group.
pub(crate) async fn withdraw(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    reply: Option<Uuid>,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    let profile = author(&mut tx, user).await?;
    if let Some(reply) = reply {
        sqlx::query_scalar::<_,bool>(
            "UPDATE swartz.community_replies SET markdown=NULL,quote=NULL WHERE id=$1 AND topic_id=$2
             AND author_id=$3 RETURNING true"
        ).bind(reply).bind(id).bind(profile).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    } else {
        sqlx::query_scalar::<_,bool>(
            "UPDATE swartz.community_topics SET title=NULL,markdown=NULL WHERE id=$1 AND author_id=$2 RETURNING true"
        ).bind(id).bind(profile).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    }
    sqlx::query(
        "UPDATE swartz.community_replies SET quote=NULL WHERE topic_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND quote IS NOT NULL"
    ).bind(id).bind(reply).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}
