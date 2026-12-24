//! Read the same completed exchanges for automatic editing and project-wide generation.
use super::{first, learning};
use crate::models::{Error, Result, textbook::Generation};
use crate::storage::conversations::{answer_text, display_text};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Read learner updates from the exact attempt, including corrections made before
/// the first answer. A steer follows beforeTool completed or started tool rows.
/// At equal positions, preserve steer order and then show the next clarification.
/// Only the chosen feedback and its question belong in the lesson material.
pub(crate) async fn exchanges(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    runs: &[Uuid],
) -> Result<Vec<Value>> {
    let rows = sqlx::query_as::<_, (Uuid, Value, Vec<Value>, Option<String>, Vec<Value>)>(
        "SELECT m.thread_id,q.native_message,ARRAY(SELECT a.native_message FROM swartz.messages a
         WHERE a.thread_id=m.thread_id AND a.run_id=m.id AND a.kind='assistant' ORDER BY a.seq),
         CASE WHEN q.is_first THEN coalesce(t.selected_text,bq.quote,(SELECT quote FROM swartz.note_quotes nq WHERE nq.thread_id=t.id)) END,
         ARRAY(
            SELECT update_text FROM (
                SELECT (s->>'beforeTool')::bigint AS position, n AS sequence,
                       jsonb_build_object('message',s->>'text') AS update_text
                FROM jsonb_array_elements(r.activity->'steers') WITH ORDINALITY AS steer(s,n)
                UNION ALL
                SELECT n-1, NULL, jsonb_build_object(
                    'question',(tool->>'input')::jsonb->>'question',
                    'reply',(tool->>'output')::jsonb->>'feedback')
                FROM jsonb_array_elements(r.activity->'tools') WITH ORDINALITY AS tools(tool,n)
                WHERE tool->>'name'='ask_user' AND tool->>'status'='completed'
            ) updates
            WHERE coalesce(update_text->>'message',update_text->>'reply','') <> ''
            ORDER BY position, sequence NULLS LAST)
         FROM swartz.textbook_material m JOIN swartz.runs r ON r.id=m.id
         JOIN swartz.threads t ON t.id=m.thread_id LEFT JOIN swartz.textbook_quotes bq ON bq.thread_id=t.id
         JOIN swartz.current_messages q ON q.id=r.user_message_id
         WHERE m.project_id=$1 AND m.owner_id=$2 AND m.id=ANY($3)
         ORDER BY m.finished_at,m.id")
        .bind(project).bind(user).bind(runs).fetch_all(pool).await?;
    if rows.is_empty() || runs.len() != rows.len() {
        return Err(Error::Conflict("book_changed"));
    }
    rows.into_iter()
        .map(|(thread, question, answer, quote, updates)| {
            Ok(json!({
                "thread":thread,"question":display_text(question,quote.as_deref())?,
                "learnerUpdates":updates,"answer":answer_text(answer)?
            }))
        })
        .collect()
}

/// Queue the entire project. No educational document is created before publication.
pub(crate) async fn start(pool: &PgPool, user: Uuid, project: Uuid) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    if let Some(book)=first(&mut tx,project).await?
        && sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM swartz.textbook_revisions WHERE book_id=$1)
            OR EXISTS(SELECT FROM swartz.textbook_jobs WHERE book_id=$1 AND status IN ('writing','queued','proposed','deferred'))")
            .bind(book).fetch_one(&mut *tx).await? {
        return Err(Error::Conflict("book_changed"))
    }
    let runs: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM swartz.textbook_material
        WHERE project_id=$1 AND owner_id=$2 ORDER BY finished_at,id FOR SHARE",
    )
    .bind(project)
    .bind(user)
    .fetch_all(&mut *tx)
    .await?;
    let run = *runs.last().ok_or(Error::Conflict("book_changed"))?;
    let generation = Generation { runs };
    super::jobs::insert(
        &mut tx,
        project,
        run,
        super::jobs::Material::Project(&generation),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Reject a changed or moved input before publishing. The project lock protects its learning revisions.
pub(super) async fn check(
    db: &mut PgConnection,
    project: Uuid,
    user: Uuid,
    generation: &Generation,
) -> Result<()> {
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (SELECT id FROM swartz.textbook_material
        WHERE project_id=$1 AND owner_id=$2 AND id=ANY($3) FOR SHARE) visible",
    )
    .bind(project)
    .bind(user)
    .bind(&generation.runs)
    .fetch_one(&mut *db)
    .await?;
    if count as usize != generation.runs.len() {
        return Err(Error::Conflict("book_changed"));
    }
    Ok(())
}
