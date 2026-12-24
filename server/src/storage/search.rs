//! Project search reads live resources and explicit visits. It never indexes inherited
//! history, tool results, provider payloads, draft proposals or superseded manuscripts.
use super::{conversations::display_text, projects};
use crate::models::{
    Result,
    conversation::{preview_text, visible_markdown},
};
use futures::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Resource type determines the workspace destination and optional category filter.
#[derive(Deserialize, Serialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub(crate) enum Kind {
    Chat,
    Annotation,
    Textbook,
    Note,
}

/// Only navigation data and a short public excerpt leave the server.
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hit {
    /// Primary chat, annotation, textbook or note.
    kind: Kind,
    /// Thread, book or note identity within the requested project.
    id: Uuid,
    /// Timeline key for a saved message or a mid-answer intervention.
    message_id: Option<String>,
    /// Current heading, absent for the book home and other resources.
    section_id: Option<Uuid>,
    /// Title displayed at the destination.
    title: String,
    /// Plain text surrounding the match.
    snippet: String,
}

/// A bounded result list with a continuation only when more matches exist.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    /// Ranked matches in stable order.
    items: Vec<Hit>,
    /// Next visible result index for the same query and category.
    next_offset: Option<usize>,
}

/// Legacy messages and quoted prompts use the same projection as the timeline.
#[derive(sqlx::FromRow)]
struct Candidate {
    /// A title and optional text to shorten before serialization.
    #[sqlx(flatten)]
    hit: Hit,
    /// Internal message from which to extract only public text.
    native: Option<Value>,
    /// Quotation prepended to the first prompt by earlier clients.
    quote: Option<String>,
}

/// Center a bounded preview on the literal match, including for non-ASCII text.
fn excerpt(text: &str, term: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let plain = visible_markdown(text);
    // Preserve a match in a note's Markdown source even if it is a link destination.
    let text = if plain.to_lowercase().contains(term) || !text.to_lowercase().contains(term) {
        &plain
    } else {
        text
    };
    let lower = text.to_lowercase();
    let start = lower
        .find(term)
        .map_or(0, |i| lower[..i].chars().count().saturating_sub(30));
    let tail = &text[text.char_indices().nth(start).map_or(0, |(i, _)| i)..];
    let sample: String = tail.chars().take(141).collect();
    let preview = preview_text(&sample, 140);
    if start == 0 {
        preview
    } else {
        format!("…{preview}")
    }
}

/// Keep recent visits independent of editing time. Filter in PostgreSQL before transferring
/// bodies, then project native JSON and remove quoted prefixes before counting matches.
pub(crate) async fn find(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    query: &str,
    kind: Option<Kind>,
    offset: usize,
) -> Result<Page> {
    let mut db = pool.acquire().await?;
    projects::destination(&mut db, user, project).await?;
    let term = query.to_lowercase();
    let limit = if term.is_empty() { 12 } else { 30 };
    let sql = r#"
    WITH threads AS (
        SELECT t.id,t.title,t.updated_at,t.last_opened_at,
          CASE WHEN t.source_thread_id IS NOT NULL OR b.id IS NOT NULL OR nq.thread_id IS NOT NULL THEN 'annotation' ELSE 'chat' END AS kind,
          coalesce(t.selected_text,nq.quote, CASE WHEN b.id IS NOT NULL THEN q.quote END) AS quote
        FROM swartz.threads t
        JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=$1
        LEFT JOIN swartz.note_quotes nq ON nq.thread_id=t.id
        LEFT JOIN swartz.textbook_quotes q ON q.thread_id=t.id
        LEFT JOIN swartz.textbooks b ON b.id=q.book_id AND b.project_id=root.project_id
        WHERE t.owner_id=$1 AND root.project_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
    ), book AS (
        SELECT b.id,r.manuscript->>'title' AS title,r.manuscript,r.created_at
        FROM swartz.textbooks b JOIN swartz.textbook_revisions r ON r.book_id=b.id
        WHERE b.project_id=$2 ORDER BY r.version DESC LIMIT 1
    ), resources AS (
        SELECT kind,id,NULL::text AS message_id,NULL::uuid AS section_id,title,
            coalesce(quote,'') AS snippet,NULL::jsonb AS native,NULL::text AS quote,
            last_opened_at AS visited,updated_at AS changed
        FROM threads
        UNION ALL
        SELECT t.kind,t.id,m.id::text,NULL,t.title,coalesce(m.native_message->>'displayText',''),
            CASE WHEN m.protocol_version=1 OR (m.is_first AND t.quote IS NOT NULL) THEN m.native_message END,
            CASE WHEN m.is_first THEN t.quote END,NULL,m.created_at
        FROM threads t JOIN swartz.current_messages m ON m.thread_id=t.id
        WHERE $3<>'' AND m.kind IN ('user','assistant') AND NOT (m.native_message ? 'steer')
        UNION ALL
        -- Mid-answer interventions are rendered from the activity in chatRows, not twice
        -- from both the activity and the underlying protocol messages.
        SELECT t.kind,t.id,r.id::text || ':steer:' || (position-1)::text || part.suffix,
            NULL,t.title,part.body,NULL,NULL,NULL,r.started_at
        FROM threads t JOIN swartz.current_runs r ON r.thread_id=t.id
        CROSS JOIN LATERAL jsonb_array_elements(r.activity->'steers') WITH ORDINALITY AS steers(entry,position)
        CROSS JOIN LATERAL (VALUES ('',entry->>'partial'),(':reply',entry->>'text')) part(suffix,body)
        WHERE $3<>'' AND part.body<>''
        UNION ALL
        SELECT 'note',id,NULL,NULL,title,markdown,NULL,NULL,last_opened_at,updated_at
        FROM swartz.notes WHERE project_id=$2 AND owner_id=$1 AND deleted_at IS NULL
        UNION ALL
        SELECT 'textbook',id,NULL,NULL,title,coalesce((SELECT markdown FROM swartz.goal_revisions
            WHERE project_id=$2 ORDER BY version DESC LIMIT 1),''),NULL,NULL,NULL,created_at FROM book
        UNION ALL
        SELECT 'textbook',b.id,NULL,(s->>'id')::uuid,s->>'title',coalesce(s->>'markdown',''),
            NULL,NULL,v.last_opened_at,b.created_at
        FROM book b CROSS JOIN LATERAL jsonb_array_elements(b.manuscript->'sections') s
        LEFT JOIN swartz.textbook_section_visits v ON v.book_id=b.id AND v.section_id=(s->>'id')::uuid
    )
    SELECT kind,id,message_id,section_id,title,CASE WHEN $3='' THEN '' ELSE snippet END AS snippet,native,quote
    FROM resources
    WHERE ($4::text IS NULL OR kind=$4) AND
       CASE WHEN $3='' THEN visited IS NOT NULL
            ELSE (message_id IS NULL AND strpos(lower(title),$3)>0)
              OR strpos(lower(snippet),$3)>0 OR native IS NOT NULL END
    ORDER BY CASE WHEN $3='' THEN 0 WHEN message_id IS NULL AND lower(title)=$3 THEN 0
                 WHEN message_id IS NULL AND strpos(lower(title),$3)>0 THEN 1 ELSE 2 END,
        visited DESC NULLS LAST,changed DESC,id,section_id,message_id
    "#;
    let mut rows = sqlx::query_as::<_, Candidate>(sql)
        .bind(user)
        .bind(project)
        .bind(&term)
        .bind(kind)
        .fetch(&mut *db);
    let mut items = Vec::new();
    let mut skipped = 0;
    while let Some(Candidate {
        mut hit,
        native,
        quote,
    }) = rows.try_next().await?
    {
        if let Some(native) = native {
            hit.snippet = display_text(native, quote.as_deref())?;
        }
        // A generated thread title often repeats the opening question verbatim.
        // Keep its higher-ranked title result and the original quoted context.
        if hit.message_id.is_some()
            && (hit.snippet.trim() == hit.title.trim()
                || !hit.snippet.to_lowercase().contains(&term))
        {
            continue;
        }
        if skipped < offset {
            skipped += 1;
            continue;
        }
        if items.len() == limit {
            return Ok(Page {
                items,
                next_offset: (!term.is_empty()).then_some(offset + limit),
            });
        }
        hit.snippet = excerpt(&hit.snippet, &term);
        items.push(hit);
    }
    Ok(Page {
        items,
        next_offset: None,
    })
}
