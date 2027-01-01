//! Resolve owner-authorized material inside a single database snapshot.
//! Stored native model messages and book editing data never enter the public payload.
use crate::{
    models::{
        Error, Result,
        community::{FollowUp, Revision, Snapshot, Turn},
        conversation::markdown_preview,
        textbook::Manuscript,
    },
    storage::{conversations::display_text, textbooks::images},
};
use serde_json::Value;
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// Page the author's own live sessions and current editions, including
/// follow-ups. The preview must still check ownership of the chosen source.
pub(crate) async fn sources(
    pool: &PgPool,
    user: Uuid,
    q: &str,
    offset: u32,
    limit: i64,
) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "WITH sources AS (
            SELECT t.id,t.title,t.updated_at,'conversation' AS kind,NULL::bigint AS version,
                   t.id<>t.root_thread_id AS follow_up
            FROM swartz.threads t JOIN swartz.threads root ON root.id=t.root_thread_id
            JOIN swartz.projects p ON p.id=root.project_id
            WHERE t.owner_id=$1 AND root.owner_id=$1 AND p.owner_id=$1
              AND t.deleted_at IS NULL AND root.deleted_at IS NULL AND p.deleted_at IS NULL
              AND EXISTS (SELECT FROM swartz.current_messages m WHERE m.thread_id=t.id AND m.kind='user')
            UNION ALL
            SELECT p.id,r.manuscript->>'title',r.created_at,'textbook',r.version,false
            FROM swartz.projects p JOIN swartz.textbooks b ON b.project_id=p.id
            JOIN LATERAL (SELECT version,manuscript,created_at FROM swartz.textbook_revisions
                          WHERE book_id=b.id ORDER BY version DESC LIMIT 1) r ON true
            WHERE p.owner_id=$1 AND p.deleted_at IS NULL
         ) SELECT jsonb_build_object('id',id,'kind',kind,'title',title,'version',version,'followUp',follow_up)
           FROM sources WHERE strpos(lower(title),lower($2))>0
           ORDER BY updated_at DESC,id LIMIT $3 OFFSET $4",
    ).bind(user).bind(q).bind(limit).bind(i64::from(offset)).fetch_all(pool).await?)
}

/// These private positions are used only for concurrency and for anchoring
/// the selected follow-up. None is a public link to a thread or a project.
#[derive(sqlx::FromRow)]
struct Positions {
    /// Main conversation, also for deep follow-ups.
    root_thread_id: Uuid,
    /// Answer selected in the parent, absent for whole-session follow-ups.
    source_message_id: Option<Uuid>,
    /// Public provenance inherited by a learner's new root.
    source_share_id: Option<Uuid>,
    /// Next sequence allocated on the root.
    main_seq: i64,
    /// Next sequence on the selected conversation.
    selected_seq: i64,
    /// Excerpt of the immediate parent, not a whole inherited transcript.
    selected_text: Option<String>,
}

/// Load the root through publication time, not through the earlier branch point.
/// A deeper follow-up has no direct anchor in the main timeline and appears last.
pub(crate) async fn conversation(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
) -> Result<(Snapshot, Revision, Option<Uuid>)> {
    let position: Positions = sqlx::query_as(
        "SELECT t.root_thread_id,t.source_message_id,t.selected_text,root.source_share_id,
                root.next_seq AS main_seq,t.next_seq AS selected_seq
         FROM swartz.threads t JOIN swartz.threads root ON root.id=t.root_thread_id
         JOIN swartz.projects p ON p.id=root.project_id
         WHERE t.id=$2 AND t.owner_id=$1 AND root.owner_id=$1 AND p.owner_id=$1
           AND t.deleted_at IS NULL AND root.deleted_at IS NULL AND p.deleted_at IS NULL",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::NotFound)?;
    let (main, after) = turns(db, position.root_thread_id, position.source_message_id).await?;
    let focus = if id != position.root_thread_id {
        let (child, _) = turns(db, id, None).await?;
        Some(FollowUp {
            after,
            quote: position.selected_text.filter(|_| after.is_some()),
            turns: child,
        })
    } else {
        None
    };
    let revision = Revision {
        main: position.main_seq,
        branch: focus.as_ref().map(|_| position.selected_seq),
    };
    let title = main
        .iter()
        .find_map(|turn| {
            let title = markdown_preview(&turn.question, 180);
            (!title.is_empty()).then_some(title)
        })
        .unwrap_or_default();
    Ok((
        Snapshot::Conversation {
            title,
            turns: main,
            focus,
        },
        revision,
        position.source_share_id,
    ))
}

/// Collapse consecutive visible assistant paragraphs into a single answer.
/// A tool result cannot become a question. The first prompt's injected passage
/// is stripped exactly as it is in the private conversation reader.
async fn turns(
    db: &mut PgConnection,
    id: Uuid,
    anchor: Option<Uuid>,
) -> Result<(Vec<Turn>, Option<usize>)> {
    let rows: Vec<(Uuid, String, Value, Option<String>)> = sqlx::query_as(
        "SELECT m.id,m.kind,m.native_message,
                CASE WHEN m.is_first THEN coalesce(t.selected_text,t.shared_context,b.quote,n.quote) END
         FROM swartz.current_messages m JOIN swartz.threads t ON t.id=m.thread_id
         LEFT JOIN swartz.textbook_quotes b ON b.thread_id=t.id
         LEFT JOIN swartz.note_quotes n ON n.thread_id=t.id
         LEFT JOIN swartz.runs r ON r.id=m.run_id AND r.thread_id=t.id
         WHERE m.thread_id=$1 AND (m.kind='user' OR (m.kind='assistant' AND r.status='succeeded'))
         ORDER BY m.seq",
    )
    .bind(id)
    .fetch_all(db)
    .await?;
    let mut items: Vec<Turn> = Vec::new();
    let mut after = None;
    for (message, kind, native, quote) in rows {
        let text = display_text(native, quote.as_deref())?;
        if kind == "user" {
            items.push(Turn {
                question: text,
                answer: String::new(),
            });
        } else if !text.trim().is_empty() {
            let turn = items
                .last_mut()
                .ok_or(Error::Conflict("session_incomplete"))?;
            if !turn.answer.is_empty() {
                turn.answer.push_str("\n\n");
            }
            turn.answer.push_str(&text);
            if Some(message) == anchor {
                after = Some(items.len() - 1);
            }
        }
    }
    if items.is_empty() {
        return Err(Error::Invalid("empty_conversation"));
    }
    Ok((items, after))
}

/// Load just the immutable manuscript and its illustration index, never
/// planning data, prior editions, personal settings, or source run records.
pub(crate) async fn textbook(
    db: &mut PgConnection,
    user: Uuid,
    project: Uuid,
    version: i64,
) -> Result<(Snapshot, Revision, Option<Uuid>)> {
    let (book, source, edition, Json(manuscript)): (Uuid, Option<Uuid>, String, Json<Manuscript>) =
        sqlx::query_as(
            "SELECT b.id,b.source_share_id,r.edition,r.manuscript FROM swartz.textbooks b
         JOIN swartz.projects p ON b.project_id=p.id
         JOIN swartz.textbook_revisions r ON r.book_id=b.id
         WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND r.version=$3",
        )
        .bind(user)
        .bind(project)
        .bind(version)
        .fetch_optional(&mut *db)
        .await?
        .ok_or(Error::NotFound)?;
    let references =
        images::references(db, book, manuscript.image_urls().into_iter().collect()).await?;
    let images = serde_json::from_value(references).map_err(anyhow::Error::from)?;
    Ok((
        Snapshot::book(manuscript, edition, images),
        Revision {
            main: version,
            branch: None,
        },
        source,
    ))
}
