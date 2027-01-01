//! Private items derive ownership from their document. Public shares have a
//! separate reader per bookmark and never carry a copy of the public snapshot.
use crate::models::{Error, Result};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Read current names and omit deleted sources or sections absent from the latest edition.
pub(crate) async fn list(pool: &PgPool, user: Uuid) -> Result<Vec<Value>> {
    let rows = sqlx::query_as(
        "SELECT jsonb_build_object('id',f.id,'noteId',n.id,'projectId',p.id,
            'shareId',post.id,'shareKind',post.content->>'kind',
            'sectionId',f.section_id,'title',coalesce(n.title,s.value->>'title',r.manuscript->>'title',post.content->>'title'),
            'parent',CASE WHEN f.section_id IS NOT NULL THEN r.manuscript->>'title' ELSE coalesce(p.title,author.name) END), coalesce(g.markdown,post.thought)
         FROM swartz.favorites f
         LEFT JOIN swartz.community_shares post ON post.id=f.share_id AND f.reader_id=$1
         LEFT JOIN swartz.community_profiles author ON author.id=post.author_id
         LEFT JOIN swartz.notes n ON n.id=f.note_id AND n.owner_id=$1 AND n.deleted_at IS NULL
         LEFT JOIN swartz.textbooks b ON b.id=f.book_id
         LEFT JOIN swartz.projects p ON p.id=b.project_id AND p.owner_id=$1 AND p.deleted_at IS NULL
         LEFT JOIN LATERAL (
           SELECT manuscript,goal_version FROM swartz.textbook_revisions WHERE book_id=b.id AND p.id IS NOT NULL
           ORDER BY version DESC LIMIT 1
         ) r ON true
         LEFT JOIN swartz.goal_revisions g
           ON f.section_id IS NULL AND g.project_id=p.id AND g.version=r.goal_version
         LEFT JOIN LATERAL jsonb_array_elements(r.manuscript->'sections') s
           ON s.value->>'id'=f.section_id::text
         WHERE post.id IS NOT NULL OR n.id IS NOT NULL OR (r.manuscript IS NOT NULL AND (f.section_id IS NULL OR s.value IS NOT NULL))
         ORDER BY f.created_at DESC, f.id"
    ).bind(user).fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .map(super::textbooks::with_goal_preview)
        .collect())
}

/// Save a note only when the authenticated account can still open it.
pub(crate) async fn note(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_,bool>(
        "WITH target AS (SELECT id FROM swartz.notes WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL),
         saved AS (INSERT INTO swartz.favorites(note_id) SELECT id FROM target ON CONFLICT DO NOTHING)
         SELECT true FROM target"
    ).bind(user).bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Resolve the project to its published book and validate an optional stable section ID.
pub(crate) async fn textbook(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    section: Option<Uuid>,
) -> Result<()> {
    sqlx::query_scalar::<_,bool>(
        "WITH target AS (
           SELECT b.id FROM swartz.projects p JOIN swartz.textbooks b ON b.project_id=p.id
           JOIN LATERAL (SELECT manuscript FROM swartz.textbook_revisions WHERE book_id=b.id
                         ORDER BY version DESC LIMIT 1) r ON true
           WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND
             ($3::uuid IS NULL OR EXISTS (SELECT FROM jsonb_array_elements(r.manuscript->'sections') s
                WHERE s->>'id'=$3::uuid::text))
         ), saved AS (INSERT INTO swartz.favorites(book_id,section_id) SELECT id,$3 FROM target ON CONFLICT DO NOTHING)
         SELECT true FROM target"
    ).bind(user).bind(project).bind(section).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Save an existing share once per reader, independent of public attribution.
pub(crate) async fn share(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query(
        "WITH target AS (SELECT id FROM swartz.community_shares WHERE id=$1 FOR KEY SHARE),
         saved AS (INSERT INTO swartz.favorites(share_id,reader_id) SELECT id,$2 FROM target ON CONFLICT DO NOTHING)
         SELECT id FROM target",
    ).bind(id).bind(user).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Delete only the shortcut. A foreign favorite and a missing one are indistinguishable.
pub(crate) async fn remove(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query(
        "DELETE FROM swartz.favorites f WHERE f.id=$2 AND (f.reader_id=$1 OR
      EXISTS (SELECT FROM swartz.notes n WHERE n.id=f.note_id AND n.owner_id=$1)
      OR EXISTS (SELECT FROM swartz.textbooks b JOIN swartz.projects p ON p.id=b.project_id
                 WHERE b.id=f.book_id AND p.owner_id=$1)) RETURNING id",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}
