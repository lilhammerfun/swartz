//! Owner-independent public reads use immutable snapshots. Private collections,
//! reaction state and mutations are always scoped to the authenticated account.
use super::author;
use crate::models::{
    Error, Result,
    community::{Feed, Snapshot},
    conversation::markdown_preview,
};
use serde_json::Value;
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// Preview and publication each read one consistent edition or pair of timelines.
pub(crate) async fn begin_snapshot(db: &mut PgConnection) -> Result<()> {
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(db)
        .await?;
    Ok(())
}

/// Resolve the public author inside the write transaction, so a concurrently
/// merged account cannot strand a post under a stale byline.
pub(crate) async fn insert(
    db: &mut PgConnection,
    user: Uuid,
    content: &Snapshot,
    thought: &str,
    source: Option<Uuid>,
) -> Result<Uuid> {
    let profile = author(db, user).await?;
    Ok(sqlx::query_scalar(
        "INSERT INTO swartz.community_shares(author_id,content,thought,source_id) VALUES($1,$2,$3,$4) RETURNING id"
    ).bind(profile).bind(Json(content)).bind(thought).bind(source).fetch_one(db).await?)
}

/// Use the same byline, social counts and private reaction flags everywhere.
const POST: &str = "SELECT jsonb_build_object(
   'id',s.id,'thought',s.thought,'date',s.created_at,'sourceId',s.source_id,
   'author',jsonb_build_object('id',p.id,'name',p.name),
   'liked',EXISTS(SELECT FROM swartz.community_likes l WHERE l.share_id=s.id AND l.user_id=$1),
   'likes',(SELECT count(*) FROM swartz.community_likes WHERE share_id=s.id),
   'comments',(SELECT count(*) FROM swartz.community_comments WHERE share_id=s.id),
   'continuations',(SELECT count(*) FROM swartz.community_shares WHERE source_id=s.id),
   'content',";
const JOIN: &str =
    ") FROM swartz.community_shares s JOIN swartz.community_profiles p ON p.id=s.author_id";

/// Lists carry question previews or a catalog excerpt. Full books, images
/// and chat histories are only delivered when a reader opens the share.
const CARD: &str = "jsonb_build_object('kind',s.content->'kind','title',s.content->'title') ||
  CASE WHEN s.content->>'kind'='textbook' THEN
    jsonb_build_object('edition',s.content->'edition',
      'chapters',(SELECT count(*) FROM jsonb_array_elements(s.content->'sections') h WHERE h->>'level'='1'),
      'preview',(SELECT left(h->>'markdown',1024) FROM jsonb_array_elements(s.content->'sections') h
                 WHERE btrim(h->>'markdown')<>'' LIMIT 1))
  ELSE jsonb_build_object('count',jsonb_array_length(s.content->'turns') +
      coalesce(jsonb_array_length(s.content#>'{focus,turns}'),0),
      'questions',jsonb_build_array(s.content#>>'{turns,1,question}',
               coalesce(s.content#>>'{focus,turns,0,question}',s.content#>>'{turns,2,question}')))
  END";

/// User-selected criteria for a public collection, applied before pagination.
pub(crate) struct Filter<'a> {
    /// Feed or directory chosen by the reader.
    pub view: Feed,
    /// Optional public profile whose posts to list.
    pub person: Option<Uuid>,
    /// Only show public continuations of this share.
    pub source: Option<Uuid>,
    /// Literal search term, including Unicode names and headings.
    pub query: &'a str,
}

/// Search public text only. The saved feed and Library read the same bookmarks.
pub(crate) async fn list(
    pool: &PgPool,
    user: Option<Uuid>,
    filter: Filter<'_>,
    offset: u32,
    limit: i64,
) -> Result<Vec<Value>> {
    // Only fixed SQL fragments vary by feed. All user values use bound parameters.
    let restriction = match filter.view {
        Feed::Discover => "true",
        Feed::Books => "s.content->>'kind'='textbook'",
        Feed::Following => {
            "EXISTS(SELECT FROM swartz.community_follows f WHERE f.user_id=$1 AND f.profile_id=s.author_id)"
        }
        Feed::Mine => "p.user_id=$1",
        Feed::Saved => {
            "EXISTS(SELECT FROM swartz.favorites f WHERE f.reader_id=$1 AND f.share_id=s.id)"
        }
    };
    let mut posts: Vec<Value> = sqlx::query_scalar(&format!(
        "{POST}{CARD}{JOIN} WHERE {restriction}
          AND ($2::uuid IS NULL OR s.author_id=$2) AND ($3::uuid IS NULL OR s.source_id=$3)
          AND ($4='' OR strpos(lower(concat_ws(' ',s.thought,p.name,s.content->>'title')),lower($4))>0
          OR EXISTS (SELECT FROM jsonb_array_elements(coalesce(s.content->'turns','[]'::jsonb) ||
                  coalesce(s.content#>'{{focus,turns}}','[]'::jsonb) || coalesce(s.content->'sections','[]'::jsonb)) entry
             WHERE strpos(lower(coalesce(entry->>'question',entry->>'title')),lower($4))>0))
          ORDER BY s.created_at DESC,s.id LIMIT $5 OFFSET $6"
    ))
    .bind(user)
    .bind(filter.person)
    .bind(filter.source)
    .bind(filter.query)
    .bind(limit)
    .bind(i64::from(offset))
    .fetch_all(pool)
    .await?;
    for post in &mut posts {
        let content = &mut post["content"];
        if let Some(body) = content["preview"].as_str() {
            content["preview"] = Value::String(markdown_preview(body, 180));
        }
        if let Some(questions) = content["questions"].as_array_mut() {
            for text in questions.iter_mut() {
                if let Some(value) = text.as_str() {
                    *text = Value::String(markdown_preview(value, 140));
                }
            }
            questions.retain(|t| t.as_str().is_some_and(|q| !q.is_empty()));
        }
    }
    Ok(posts)
}

/// A withdrawn share has no public reader, even for its original author.
pub(crate) async fn read(pool: &PgPool, user: Option<Uuid>, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(&format!("{POST}s.content{JOIN} WHERE s.id=$2"))
        .bind(user)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or(Error::NotFound)
}

/// Lock the public source against withdrawal while a private copy is created.
pub(crate) async fn material(db: &mut PgConnection, id: Uuid) -> Result<Snapshot> {
    let Json(snapshot) =
        sqlx::query_scalar("SELECT content FROM swartz.community_shares WHERE id=$1 FOR SHARE")
            .bind(id)
            .fetch_optional(db)
            .await?
            .ok_or(Error::NotFound)?;
    Ok(snapshot)
}

/// Remove the public copy and its interactions. Private copies use independent data.
pub(crate) async fn withdraw(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query(
        "DELETE FROM swartz.community_shares s USING swartz.community_profiles p
        WHERE s.id=$1 AND p.id=s.author_id AND p.user_id=$2 RETURNING s.id",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// An inbox link pins its comment to the first page. Apply the same ordering to
/// every offset so the referenced comment never appears twice.
pub(crate) async fn comments(
    pool: &PgPool,
    id: Uuid,
    focus: Option<Uuid>,
    offset: u32,
    limit: i64,
) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('id',c.id,'body',c.body,'date',c.created_at,
            'author',jsonb_build_object('id',p.id,'name',p.name))
       FROM swartz.community_comments c JOIN swartz.community_profiles p ON p.id=c.author_id
       WHERE c.share_id=$1 ORDER BY (c.id=$4) DESC,c.created_at DESC,c.id LIMIT $2 OFFSET $3",
    )
    .bind(id)
    .bind(limit)
    .bind(i64::from(offset))
    .bind(focus)
    .fetch_all(pool)
    .await?)
}

/// Only an opted-in public profile can author a comment.
pub(crate) async fn comment(pool: &PgPool, user: Uuid, id: Uuid, body: &str) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    let profile = author(&mut tx, user).await?;
    let comment = sqlx::query_scalar(
        "INSERT INTO swartz.community_comments(share_id,author_id,body)
         SELECT id,$2,$3 FROM swartz.community_shares WHERE id=$1 FOR KEY SHARE RETURNING id",
    )
    .bind(id)
    .bind(profile)
    .bind(body)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    tx.commit().await?;
    Ok(comment)
}

/// Scope removal to the original comment author and the selected share.
pub(crate) async fn remove_comment(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    comment: Uuid,
) -> Result<()> {
    sqlx::query(
        "DELETE FROM swartz.community_comments c USING swartz.community_profiles p
        WHERE c.id=$1 AND c.share_id=$2 AND c.author_id=p.id AND p.user_id=$3 RETURNING c.id",
    )
    .bind(comment)
    .bind(id)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Repeated likes preserve the original timestamp and inbox receipt.
pub(crate) async fn like(pool: &PgPool, user: Uuid, id: Uuid, enabled: bool) -> Result<()> {
    if enabled {
        sqlx::query(
            "WITH target AS (SELECT id FROM swartz.community_shares WHERE id=$1 FOR KEY SHARE),
             saved AS (INSERT INTO swartz.community_likes(share_id,user_id) SELECT id,$2 FROM target ON CONFLICT DO NOTHING)
             SELECT id FROM target",
        ).bind(id).bind(user).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    } else {
        sqlx::query("DELETE FROM swartz.community_likes WHERE share_id=$1 AND user_id=$2")
            .bind(id)
            .bind(user)
            .execute(pool)
            .await?;
    }
    Ok(())
}
