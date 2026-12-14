//! Thread, message and run persistence; all live reads enforce the owning thread's visibility.
use crate::models::{
    Error, Result,
    conversation::{Outcome, passage_prefix, preview_text, visible_markdown},
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, QueryBuilder};
use uuid::Uuid;

/// Internal thread row includes immutable context, never sent wholesale to the browser.
#[derive(sqlx::FromRow)]
pub struct Thread {
    /// Stable identity of this conversation thread.
    pub id: Uuid,
    /// Personal account that owns the thread and its messages.
    pub owner_id: Uuid,
    /// Root conversation grouping all related subthreads in the flat UI list.
    pub root_thread_id: Uuid,
    /// Immediate source thread; absent for a root conversation.
    pub source_thread_id: Option<Uuid>,
    /// Final answer used as the branch point; absent for a root conversation.
    pub source_message_id: Option<Uuid>,
    /// Text selected at branching time; absent for a root conversation.
    pub selected_text: Option<String>,
    /// Immutable native-message history inherited when this thread was created.
    pub inherited_messages: Value,
    /// Next message sequence number allocated under the thread transaction lock.
    pub next_seq: i64,
    /// Soft-deletion timestamp; a value excludes the thread from normal operations.
    pub deleted_at: Option<DateTime<Utc>>,
}
/// Internal execution record carries saved input, not credential material.
#[derive(sqlx::FromRow)]
pub struct Run {
    /// Identity of one attempt to answer a user message.
    pub id: Uuid,
    /// Thread whose execution slot and message history this run uses.
    pub thread_id: Uuid,
    /// Original user message shared by all retries of the same question.
    pub user_message_id: Uuid,
    /// Input fingerprint used to reject different input under the same request key.
    pub request_fingerprint: String,
    /// Persisted execution state governing cancellation, completion and retry.
    pub status: String,
    /// Fixed model input snapshot with no credential material.
    pub request_snapshot: Value,
    /// True if an answer was generated, false if definitely not, or None if unknown.
    pub answer_generated: Option<bool>,
}
/// Read or lock a thread, optionally including tombstones for idempotent deletion.
pub async fn thread(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    lock: bool,
    deleted: bool,
) -> Result<Thread> {
    let sql = format!(
        "SELECT id,owner_id,root_thread_id,source_thread_id,source_message_id,
          coalesce(selected_text,(SELECT quote FROM swartz.textbook_quotes WHERE thread_id=threads.id)) AS selected_text,
          inherited_messages,next_seq,deleted_at FROM swartz.threads WHERE owner_id=$1 AND id=$2 {} {}",
        if deleted {
            ""
        } else {
            "AND deleted_at IS NULL"
        },
        if lock { "FOR UPDATE" } else { "" }
    );
    sqlx::query_as(&sql)
        .bind(user)
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or(Error::NotFound)
}
/// Serialize forks with subtree deletion without fetching the inherited history
/// twice. The caller re-reads the source after acquiring its root's lock.
pub async fn lock_root(db: &mut PgConnection, user: Uuid, source: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "SELECT root.id FROM swartz.threads t
         JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
         WHERE t.owner_id=$1 AND t.id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
         FOR UPDATE OF root",
    )
    .bind(user)
    .bind(source)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Read only the first question and its successful reply for inline branch previews.
/// Joining by the run's question prevents a later reply from filling a failed first turn.
#[derive(sqlx::FromRow)]
struct ThreadView {
    /// Owner-scoped public thread fields shared by tabs, lists and source links.
    identity: Value,
    /// Native first question of a branch. Absent for roots and unasked follow-ups.
    question: Option<Value>,
    /// Final message of that question only, never tool activity or inherited context.
    answer: Option<Value>,
}

impl ThreadView {
    /// Keep the response bounded and independent of custom titles and subsequent turns.
    fn into_public(self) -> Result<Value> {
        let mut thread = self.identity;
        if let Some(question) = self.question {
            let text = display_text(question, thread["selectedText"].as_str())?;
            thread["questionPreview"] = json!(preview_text(&text, 120));
        }
        if let Some(answer) = self.answer {
            let text = display_text(answer, None)?;
            thread["answerPreview"] = json!(preview_text(&visible_markdown(&text), 180));
        }
        Ok(thread)
    }
}

/// The source and related lists share one query. Root chats skip both preview lookups.
const THREAD_VIEW: &str = "
    SELECT jsonb_build_object(
        'id', t.id, 'title', t.title, 'rootThreadId', t.root_thread_id,
        'sourceThreadId', t.source_thread_id, 'sourceMessageId', t.source_message_id,
        'sourceBlockStart', t.source_block_start,
        'selectedText', coalesce(t.selected_text,bq.quote),
        'bookOrigin', CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('bookId',b.id,
            'sectionId',bq.section_id,'version',bq.version,'occurrence',bq.occurrence) END,
        'createdAt', t.created_at, 'updatedAt', t.updated_at,
        'projectId', root.project_id, 'activeRunId', active.id, 'activeRunStatus', active.status
    ) AS identity, q.native_message AS question,
    (SELECT m.native_message FROM swartz.runs r
     JOIN swartz.messages m ON m.thread_id=r.thread_id AND m.id=r.result_message_id
     WHERE r.thread_id=q.thread_id AND r.user_message_id=q.id AND r.status='succeeded'
     LIMIT 1) AS answer
    FROM swartz.threads t
    JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
    LEFT JOIN swartz.textbook_quotes bq ON bq.thread_id=t.id
    LEFT JOIN swartz.textbooks b ON b.id=bq.book_id AND b.project_id=root.project_id
    LEFT JOIN swartz.runs active ON active.thread_id=t.id AND active.status IN ('running','cancelling')
    LEFT JOIN swartz.messages q ON t.source_thread_id IS NOT NULL
        AND q.thread_id=t.id AND q.seq=1 AND q.kind='user'
    WHERE t.deleted_at IS NULL AND root.deleted_at IS NULL AND t.owner_id=";

/// All detail and list queries start from the same live, owner-scoped projection.
fn thread_query(user: Uuid) -> QueryBuilder<'static, Postgres> {
    let mut query = QueryBuilder::new(THREAD_VIEW);
    query.push_bind(user);
    query
}

/// The sidebar, related list and source answer use different thread relationships.
pub enum ThreadList {
    /// Main conversations across all projects when no filter is supplied.
    Roots,
    /// Main conversations belonging to this project.
    Project(Uuid),
    /// Main conversations without a project (Default).
    Ungrouped,
    /// All descendants of the supplied root, independent of depth.
    Related(Uuid),
    /// Only direct branches of a source thread, optionally for one answer.
    Children(Uuid, Option<Uuid>),
}

/// Apply provenance and keyset filters in PostgreSQL. The complete timeline
/// requests all direct children, while list endpoints supply a page size.
pub async fn list(
    pool: &PgPool,
    user: Uuid,
    scope: ThreadList,
    before: Option<(DateTime<Utc>, Uuid)>,
    limit: Option<i64>,
) -> Result<Vec<Value>> {
    let mut query = thread_query(user);
    match scope {
        ThreadList::Roots | ThreadList::Project(_) | ThreadList::Ungrouped => {
            query.push(" AND t.id=t.root_thread_id");
            if let ThreadList::Project(id) = scope {
                query.push(" AND t.project_id=").push_bind(id);
            } else if matches!(scope, ThreadList::Ungrouped) {
                query.push(" AND t.project_id IS NULL");
            }
        }
        ThreadList::Related(root) => {
            query
                .push(" AND t.id<>t.root_thread_id AND t.root_thread_id=")
                .push_bind(root);
        }
        ThreadList::Children(source, message) => {
            query.push(" AND t.source_thread_id=").push_bind(source);
            if let Some(id) = message {
                query.push(" AND t.source_message_id=").push_bind(id);
            }
        }
    }
    if let Some((time, id)) = before {
        query
            .push(" AND (t.updated_at,t.id)<(")
            .push_bind(time)
            .push(",")
            .push_bind(id)
            .push(")");
    }
    query.push(" ORDER BY t.updated_at DESC,t.id DESC");
    if let Some(limit) = limit {
        query.push(" LIMIT ").push_bind(limit);
    }
    query
        .build_query_as::<ThreadView>()
        .fetch_all(pool)
        .await?
        .into_iter()
        .map(ThreadView::into_public)
        .collect()
}
/// Return a thread's readable identity and current active run.
pub async fn view(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Value> {
    thread_query(user)
        .push(" AND t.id=")
        .push_bind(id)
        .build_query_as::<ThreadView>()
        .fetch_optional(pool)
        .await?
        .ok_or(Error::NotFound)?
        .into_public()
}
/// Insert a root or child thread with its complete fixed prefix in one row.
pub async fn insert(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    source: Option<(&Thread, Uuid, &str, Option<i32>)>,
    history: Value,
) -> Result<()> {
    let (root, source_id, message, text, block) = match source {
        Some((t, m, text, block)) => (t.root_thread_id, Some(t.id), Some(m), Some(text), block),
        None => (id, None, None, None, None),
    };
    sqlx::query("INSERT INTO swartz.threads(id,owner_id,title,root_thread_id,source_thread_id,source_message_id,selected_text,inherited_messages,source_block_start) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)")
        .bind(id).bind(user).bind(title).bind(root).bind(source_id).bind(message).bind(text).bind(history).bind(block).execute(db).await?;
    Ok(())
}
/// Rename a live thread without changing its source or context.
pub async fn rename(pool: &PgPool, user: Uuid, id: Uuid, title: &str) -> Result<()> {
    let n=sqlx::query("UPDATE swartz.threads SET title=$3,title_is_custom=true,updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL").bind(user).bind(id).bind(title).execute(pool).await?.rows_affected();
    if n == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}
/// Locate a completed final answer; partial output cannot be a branch point.
pub async fn source_seq(db: &mut PgConnection, thread: Uuid, message: Uuid) -> Result<i64> {
    sqlx::query_scalar("SELECT m.seq FROM swartz.messages m JOIN swartz.runs r ON r.result_message_id=m.id AND r.thread_id=m.thread_id WHERE m.thread_id=$1 AND m.id=$2 AND r.status='succeeded'").bind(thread).bind(message).fetch_optional(db).await?.ok_or(Error::Conflict("source_not_completed"))
}
/// Read protocol-complete own history up to an immutable boundary.
pub async fn history(db: &mut PgConnection, thread: Uuid, through: i64) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT native_message FROM swartz.messages WHERE thread_id=$1 AND seq<=$2 ORDER BY seq",
    )
    .bind(thread)
    .bind(through)
    .fetch_all(db)
    .await?)
}
/// Set or clear one owner's vote. Only a successful run's final answer is rateable.
pub async fn answer_feedback(
    pool: &PgPool,
    user: Uuid,
    thread: Uuid,
    message: Uuid,
    helpful: Option<bool>,
) -> Result<()> {
    let updated = sqlx::query(
        "UPDATE swartz.messages AS m SET helpful = $4
         FROM swartz.threads AS t, swartz.runs AS r
         WHERE t.owner_id = $1 AND t.id = $2 AND t.deleted_at IS NULL
           AND m.thread_id = t.id AND m.id = $3 AND m.kind = 'assistant'
           AND r.thread_id = t.id AND r.result_message_id = m.id AND r.status = 'succeeded'",
    )
    .bind(user)
    .bind(thread)
    .bind(message)
    .bind(helpful)
    .execute(pool)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

/// Give an explicit Learning request or private editor a small window into
/// earlier, completed discussions in this project. Only visible question and
/// answer excerpts travel across chats, never attachments or tool transcripts.
pub(crate) async fn recent_discussions(
    db: impl sqlx::PgExecutor<'_>,
    project: Uuid,
    user: Uuid,
    run: Uuid,
) -> Result<Vec<Value>> {
    let rows: Vec<(Value, Vec<Value>)> = sqlx::query_as(
        "SELECT q.native_message, ARRAY(SELECT m.native_message FROM swartz.messages m
           WHERE m.thread_id=r.thread_id AND m.run_id=r.id AND m.kind='assistant' ORDER BY m.seq)
         FROM swartz.runs r
         JOIN swartz.threads t ON t.id=r.thread_id
         JOIN swartz.threads root ON root.id=t.root_thread_id
         JOIN swartz.messages q ON q.id=r.user_message_id
         WHERE root.project_id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
         AND r.status='succeeded' AND r.finished_at < (SELECT started_at FROM swartz.runs WHERE id=$3)
         ORDER BY r.finished_at DESC LIMIT 5",
    ).bind(project).bind(user).bind(run).fetch_all(db).await?;
    let mut discussions = Vec::new();
    for (q, a) in rows.into_iter().rev() {
        discussions.push(json!({"question":preview_text(&display_text(q,None)?,400),
            "answer":preview_text(&answer_text(a)?,900)}));
    }
    Ok(discussions)
}

/// A tutor can explain a subject before recording its plan links, then end with
/// a short acknowledgment. Keep all visible assistant text in teaching order.
/// Rig's text projection excludes hidden reasoning and tool call arguments.
pub(crate) fn answer_text(parts: Vec<Value>) -> Result<String> {
    let mut paragraphs = Vec::new();
    for part in parts {
        let text = display_text(part, None)?;
        if !text.trim().is_empty() {
            paragraphs.push(text);
        }
    }
    Ok(paragraphs.join("\n\n"))
}

/// Read the same public text for a timeline and a preview. Omit attachments, tool
/// messages and the quote prefix added to the native first question for the model.
pub(crate) fn display_text(native: Value, quote: Option<&str>) -> Result<String> {
    use rig::message::{Message, UserContent};
    let message: Message = serde_json::from_value(native).map_err(anyhow::Error::from)?;
    let mut text = match &message {
        Message::Assistant(answer) => answer.text(),
        Message::User { content } => match content.first() {
            Some(UserContent::Text(text)) => text.text().to_owned(),
            _ => message.rag_text().unwrap_or_default(),
        },
        _ => message.rag_text().unwrap_or_default(),
    };
    if let Some(quote) = quote {
        let prefix = passage_prefix(quote);
        if text.starts_with(&prefix) {
            text.drain(..prefix.len());
        }
    }
    Ok(text)
}

/// Read rendered messages through a live owned thread, keeping hidden inherited context server-side.
pub async fn messages(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Vec<Value>> {
    let records = sqlx::query_as::<
        _,
        (
            Uuid,
            i64,
            String,
            Value,
            Option<Uuid>,
            bool,
            Option<String>,
            Option<bool>,
        ),
    >(
        "SELECT m.id, m.seq, m.kind, m.native_message, m.run_id,
                coalesce(r.status='succeeded' AND r.result_message_id=m.id, false),
                CASE WHEN m.seq=1 THEN coalesce(t.selected_text,(SELECT quote FROM swartz.textbook_quotes WHERE thread_id=t.id)) END, m.helpful
         FROM swartz.messages m
         JOIN swartz.threads t ON t.id=m.thread_id
         LEFT JOIN swartz.runs r ON r.id=m.run_id
         WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL
            AND (m.kind='user' OR m.id=r.result_message_id) ORDER BY m.seq",
    )
    .bind(id)
    .bind(user)
    .fetch_all(pool)
    .await?;
    records
        .into_iter()
        .map(|(id, seq, kind, native, run, can_branch, quote, helpful)| {
            let display = display_text(native, quote.as_deref())?;
            Ok(json!({
                "id":id, "seq":seq, "kind":kind, "text":display,
                "runId":run, "canBranch":can_branch, "helpful":helpful
            }))
        })
        .collect()
}
/// Return the non-secret routing pair so a reopened thread can offer its last model.
/// Only an unanswered failure with no conflicting attempt is eligible for retry.
const RUN_VIEW: &str = "
    SELECT r.activity || jsonb_build_object(
        'attachments', coalesce(r.request_snapshot->'attachments','[]'::jsonb),
        'id', r.id, 'threadId', r.thread_id, 'userMessageId', r.user_message_id,
        'connectionId', r.request_snapshot->>'connectionId', 'modelId', r.request_snapshot->>'modelId',
        'retryOf', r.retry_of, 'status', r.status, 'partialOutput', r.partial_output,
        'revision', r.revision, 'resultMessageId', r.result_message_id, 'errorCode', r.error_code,
        'canRetry', r.status = 'failed' AND r.answer_generated IS FALSE AND NOT EXISTS (
            SELECT 1 FROM swartz.runs x
            WHERE x.thread_id = r.thread_id AND (
                x.status IN ('running', 'cancelling') OR
                (x.user_message_id = r.user_message_id AND x.status = 'succeeded')
            )
        )
    ), coalesce(jsonb_agg(m.native_message ORDER BY m.seq)
        FILTER (WHERE m.id IS NOT NULL), '[]'::jsonb)
    FROM swartz.runs r
    LEFT JOIN swartz.messages m ON m.thread_id=r.thread_id AND m.run_id=r.id
        AND m.kind='assistant' AND m.id<>r.result_message_id
    WHERE r.thread_id = $1 AND ($2::uuid IS NULL OR r.id = $2)
    GROUP BY r.id
    ORDER BY r.started_at, r.id";

/// Read intermediate turns alongside each run without sending protocol blocks to the browser.
type RunView = (Value, sqlx::types::Json<Vec<rig::message::Message>>);

/// A single model turn can dispatch several tools. Show only its public text
/// before the first of those tools, using the same positions as the live stream.
fn public_run((mut view, sqlx::types::Json(turns)): RunView) -> Value {
    let mut position = 0;
    for message in turns {
        if let rig::message::Message::Assistant(turn) = message {
            let calls = turn.tool_calls().count();
            let text = turn.text();
            if calls > 0 && !text.trim().is_empty() {
                view["leadIns"][position.to_string()] = Value::String(text);
            }
            position += calls;
        }
    }
    view
}

/// Read all runs for one timeline so failures remain attached to their original questions.
pub async fn run_views(pool: &PgPool, thread: Uuid) -> Result<Vec<Value>> {
    Ok(sqlx::query_as::<_, RunView>(RUN_VIEW)
        .bind(thread)
        .bind(None::<Uuid>)
        .fetch_all(pool)
        .await?
        .into_iter()
        .map(public_run)
        .collect())
}

/// Read a single run within the caller's authorized thread without loading the entire timeline.
pub async fn run_view(pool: &PgPool, thread: Uuid, id: Uuid) -> Result<Value> {
    sqlx::query_as::<_, RunView>(RUN_VIEW)
        .bind(thread)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .map(public_run)
        .ok_or(Error::NotFound)
}
/// Read a run within the already authorized thread; lock ordering is thread then run.
pub async fn run(db: &mut PgConnection, thread: Uuid, id: Uuid) -> Result<Run> {
    sqlx::query_as("SELECT id,thread_id,user_message_id,request_fingerprint,status,request_snapshot,answer_generated FROM swartz.runs WHERE thread_id=$1 AND id=$2 FOR UPDATE").bind(thread).bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)
}
/// Resolve a duplicate request before checking whether the thread is busy.
pub async fn duplicate(
    db: &mut PgConnection,
    thread: Uuid,
    key: Uuid,
) -> Result<Option<(Uuid, String)>> {
    Ok(sqlx::query_as(
        "SELECT id,request_fingerprint FROM swartz.runs WHERE thread_id=$1 AND request_key=$2",
    )
    .bind(thread)
    .bind(key)
    .fetch_optional(db)
    .await?)
}
/// Reject overlapping generation within one thread and successful retries of the same question.
pub async fn busy(db: &mut PgConnection, thread: Uuid, question: Option<Uuid>) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM swartz.runs WHERE thread_id=$1 AND (status IN ('running','cancelling') OR (user_message_id=$2 AND status='succeeded')))").bind(thread).bind(question).fetch_one(db).await?)
}
/// Append one native message at the sequence allocated by the owning thread transaction.
pub async fn append(
    db: &mut PgConnection,
    thread: Uuid,
    id: Uuid,
    seq: i64,
    kind: &str,
    native: Value,
    run: Option<Uuid>,
) -> Result<()> {
    sqlx::query("INSERT INTO swartz.messages(id,thread_id,seq,kind,native_message,run_id) VALUES($1,$2,$3,$4,$5,$6)").bind(id).bind(thread).bind(seq).bind(kind).bind(native).bind(run).execute(db).await?;
    Ok(())
}
/// Advance message allocation and derive a first-question title without model calls.
pub async fn advance(
    db: &mut PgConnection,
    thread: Uuid,
    next: i64,
    title: Option<&str>,
) -> Result<()> {
    sqlx::query("UPDATE swartz.threads SET next_seq=$2,updated_at=now(),title=CASE WHEN NOT title_is_custom AND next_seq=1 AND $3::text IS NOT NULL THEN $3 ELSE title END WHERE id=$1").bind(thread).bind(next).bind(title).execute(db).await?;
    Ok(())
}
/// A single admitted attempt binds an input snapshot to one question and idempotency key.
pub struct Admission<'a> {
    /// Thread already authorized and locked by the admitting transaction.
    pub thread: Uuid,
    /// Fresh identity allocated for this execution attempt.
    pub id: Uuid,
    /// Original user message reused when retrying the question.
    pub question: Uuid,
    /// Client-generated idempotency key retained across admission retransmissions.
    pub key: Uuid,
    /// Stable digest used to detect different input under the same request key.
    pub fingerprint: &'a str,
    /// Previous attempt being retried; absent for the initial request.
    pub retry: Option<Uuid>,
    /// Native messages and model selection captured without credentials.
    pub input: Value,
}
/// Atomically admit a run with the user's fixed nonsecret model input.
pub async fn admit(db: &mut PgConnection, admission: &Admission<'_>) -> Result<()> {
    let Admission {
        thread,
        id,
        question,
        key,
        fingerprint,
        retry,
        input,
    } = admission;
    sqlx::query("INSERT INTO swartz.runs(id,thread_id,user_message_id,request_key,request_fingerprint,retry_of,status,request_snapshot) VALUES($1,$2,$3,$4,$5,$6,'running',$7)").bind(id).bind(thread).bind(question).bind(key).bind(fingerprint).bind(retry).bind(input).execute(db).await?;
    Ok(())
}
/// Publish final persisted state and output atomically with any appended protocol messages.
pub async fn finish(
    db: &mut PgConnection,
    id: Uuid,
    status: &str,
    generated: Option<bool>,
    result: Option<Uuid>,
    outcome: &Outcome,
    error: Option<&str>,
) -> Result<()> {
    let mut activity = if result.is_some() {
        json!(outcome.activity)
    } else {
        outcome.live_activity()
    };
    if let Some((project, items)) = &outcome.learning {
        let items = items.lock().await;
        // The exchange can outlive its original project membership. Lock the root
        // before attributing it. A move or cancellation preserves the answer's
        // actual outcome without recording a lesson against the wrong project.
        let saved = result.is_some()
            && !items.is_empty()
            && sqlx::query_scalar::<_, Uuid>(
                "SELECT root.id FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
             JOIN swartz.threads root ON root.id=t.root_thread_id
             WHERE r.id=$1 AND root.project_id=$2 AND root.deleted_at IS NULL FOR SHARE OF root",
            )
            .bind(id)
            .bind(project)
            .fetch_optional(&mut *db)
            .await?
            .is_some();
        if saved {
            super::learning::record(db, *project, id, &items).await?;
        }
        // Only the public activity changes here. Rig's original pending result
        // remains in the protocol history exactly as the model received it.
        if let Some(tools) = activity["tools"].as_array_mut() {
            for tool in tools
                .iter_mut()
                .filter(|t| t["name"] == "record_learning" && t["status"] == "completed")
            {
                tool["output"] = Value::String(
                    json!({"status":if saved {"linked"} else {"not_saved"}}).to_string(),
                );
            }
        }
    }
    sqlx::query("UPDATE swartz.runs SET status=$2,answer_generated=$3,result_message_id=$4,partial_output=$5,error_code=$6,activity=$7,finished_at=now(),revision=revision+1 WHERE id=$1").bind(id).bind(status).bind(generated).bind(result).bind(if result.is_some() {json!([])} else {json!([outcome.text])}).bind(error).bind(activity).execute(db).await?;
    Ok(())
}
/// Persist a coarse stream snapshot; do not overwrite an already finalized record.
pub async fn progress(pool: &PgPool, id: Uuid, output: &Outcome, revision: i64) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET partial_output=$2,activity=$4,revision=greatest(revision,$3) WHERE id=$1 AND status IN ('running','cancelling')").bind(id).bind(json!([output.text])).bind(revision).bind(output.live_activity()).execute(pool).await?;
    Ok(())
}
/// Only a successful, owned run may supply a note draft. Lock its decision against repeated clicks.
pub async fn lock_activity(
    db: &mut PgConnection,
    user: Uuid,
    thread: Uuid,
    run: Uuid,
) -> Result<Value> {
    sqlx::query_scalar("SELECT r.activity FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        WHERE r.id=$1 AND t.id=$2 AND t.owner_id=$3 AND t.deleted_at IS NULL AND r.status='succeeded'
        FOR UPDATE OF r")
        .bind(run).bind(thread).bind(user).fetch_optional(db).await?.ok_or(Error::NotFound)
}

/// Store the decision and any new note ID as part of the locked run.
pub async fn save_activity(db: &mut PgConnection, run: Uuid, activity: Value) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET activity=$2,revision=revision+1 WHERE id=$1")
        .bind(run)
        .bind(activity)
        .execute(db)
        .await?;
    Ok(())
}

/// Mark cancellation requested, keeping the active slot occupied until execution ends.
pub async fn cancelling(db: &mut PgConnection, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET status='cancelling' WHERE id=$1 AND status='running'")
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}
/// Lock a stable subtree, soft-delete it and request cancellation under the same transaction.
pub async fn delete_tree(db: &mut PgConnection, id: Uuid) -> Result<Vec<Uuid>> {
    let ids:Vec<Uuid>=sqlx::query_scalar("WITH RECURSIVE scope AS (SELECT id FROM swartz.threads WHERE id=$1 UNION ALL SELECT t.id FROM swartz.threads t JOIN scope s ON t.source_thread_id=s.id) SELECT t.id FROM swartz.threads t JOIN scope s ON t.id=s.id ORDER BY t.id FOR UPDATE OF t").bind(id).fetch_all(&mut *db).await?;
    sqlx::query("UPDATE swartz.threads SET deleted_at=now(),updated_at=now() WHERE id=ANY($1) AND deleted_at IS NULL").bind(&ids).execute(&mut *db).await?;
    Ok(sqlx::query_scalar("UPDATE swartz.runs SET status='cancelling' WHERE thread_id=ANY($1) AND status IN ('running','cancelling') RETURNING id").bind(&ids).fetch_all(db).await?)
}
/// Single-instance startup marks abandoned work interrupted; never replay a potentially charged call.
pub async fn interrupt_abandoned(pool: &PgPool) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET status='interrupted',finished_at=now(),error_code='interrupted',revision=revision+1 WHERE status IN ('running','cancelling')").execute(pool).await?;
    Ok(())
}

/// Preserve an explicitly provided title when the first user question is admitted.
pub async fn custom_title(db: &mut PgConnection, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.threads SET title_is_custom=true WHERE id=$1")
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

/// Assign membership on the already locked root; no history or subthread row is rewritten.
pub async fn set_project(
    db: &mut PgConnection,
    user: Uuid,
    root: Uuid,
    project: Option<Uuid>,
) -> Result<()> {
    sqlx::query("UPDATE swartz.threads SET project_id=$3 WHERE owner_id=$1 AND id=$2 AND id=root_thread_id AND deleted_at IS NULL")
        .bind(user).bind(root).bind(project).execute(db).await?;
    Ok(())
}
