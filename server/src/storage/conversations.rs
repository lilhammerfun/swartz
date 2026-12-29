//! Thread, message and run persistence; all live reads enforce the owning thread's visibility.
pub(crate) mod annotations;
use crate::models::{
    Error, Result,
    conversation::{
        Checkpoint, Outcome, RunKey, SourceRange, infer_ranges, passage_prefix, preview_text,
        visible_blocks,
    },
};
use chrono::{DateTime, Utc};
use rig::message::{Message, UserContent};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, QueryBuilder};
use std::sync::Arc;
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
          coalesce(selected_text,(SELECT quote FROM swartz.textbook_quotes WHERE thread_id=threads.id),(SELECT quote FROM swartz.note_quotes WHERE thread_id=threads.id)) AS selected_text,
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

/// Project the first question and its successful reply for both book and chat discussions.
/// Joining by the run's question prevents a later reply from filling a failed first turn.
#[derive(sqlx::FromRow)]
struct ThreadView {
    /// Owner-scoped public thread fields shared by tabs, lists and source links.
    identity: Value,
    /// Native first question, absent for ordinary chats and drafts.
    question: Option<Value>,
    /// Final message of that question only, never tool activity or inherited context.
    answer: Option<Value>,
}

impl ThreadView {
    /// Project only the first exchange, independent of custom titles and subsequent turns.
    fn into_public(self) -> Result<Value> {
        let mut thread = self.identity;
        if let Some(question) = self.question {
            let quote = thread["selectedText"]
                .as_str()
                .or_else(|| thread["quote"].as_str());
            let text = display_text(question, quote)?;
            thread["questionPreview"] = json!(preview_text(&text, 120));
        }
        if let Some(answer) = self.answer {
            let text = display_text(answer, None)?;
            // Preserve paragraph breaks. Only the reader knows how many lines fit
            // after wrapping for the current pane width and font.
            let mut reply = String::new();
            visible_blocks(&text, |_, block| {
                if !reply.is_empty() {
                    reply.push('\n');
                }
                reply.push_str(block.trim());
            });
            thread["answerPreview"] = Value::String(reply);
        }
        Ok(thread)
    }
}

/// Record root and annotation visits without changing conversation activity order.
pub(crate) async fn open_thread(pool: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "UPDATE swartz.threads t SET last_opened_at=statement_timestamp(),last_left_at=NULL
         FROM swartz.threads root WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL
         AND root.id=t.root_thread_id AND root.owner_id=t.owner_id AND root.deleted_at IS NULL
         RETURNING t.id",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Keep the sidebar and subthread contract independent of the reader's quotation metadata.
const THREAD_IDENTITY: &str = "jsonb_build_object(
        'id', t.id, 'title', t.title, 'rootThreadId', t.root_thread_id,
        'sourceThreadId', t.source_thread_id, 'sourceMessageId', t.source_message_id,
        'sourceRanges', coalesce(t.source_ranges,bq.source_ranges,nq.source_ranges), 'lastOpenedAt',t.last_opened_at,
        'selectedText', coalesce(t.selected_text,bq.quote,nq.quote),
         'annotation', CASE WHEN t.source_message_id IS NOT NULL THEN jsonb_build_object('kind','answer')
          WHEN t.source_thread_id IS NOT NULL THEN jsonb_build_object('kind','history')
          WHEN nq.note_id IS NOT NULL THEN jsonb_build_object('kind','note','noteId',nq.note_id,'version',nq.version)
            WHEN b.id IS NOT NULL THEN jsonb_build_object('kind',CASE WHEN bq.section_id IS NULL THEN 'contents' ELSE 'section' END,'bookId',b.id,
            'sectionId',bq.section_id,'version',bq.version,'occurrence',bq.occurrence) END,
        'createdAt', t.created_at, 'updatedAt', t.updated_at,
        'projectId', root.project_id, 'activeRunId', active.id, 'activeRunStatus',
        CASE WHEN active.status='running' AND active.activity->>'paused'='true'
             THEN 'paused' ELSE active.status END
    )";

/// A book discussion belongs to the quoted edition even when its chat title changes.
const DISCUSSION_IDENTITY: &str = "jsonb_build_object(
    'threadId',t.id,'title',t.title,'createdAt',t.created_at,
    'version',bq.version,'sectionId',bq.section_id,'quote',bq.quote,
    'occurrence',bq.occurrence,'heading',bq.heading,'sourceRanges',bq.source_ranges
)";

/// Both projections enforce the same owner, live project, and first-turn constraints.
const THREAD_VIEW: &str = " AS identity, q.native_message AS question,
    (SELECT m.native_message FROM swartz.runs r
     JOIN swartz.messages m ON m.thread_id=r.thread_id AND m.id=r.result_message_id
     WHERE r.thread_id=q.thread_id AND r.user_message_id=q.id AND r.status='succeeded'
     LIMIT 1) AS answer
    FROM swartz.threads t
    JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
    LEFT JOIN swartz.note_quotes nq ON nq.thread_id=t.id
    LEFT JOIN swartz.textbook_quotes bq ON bq.thread_id=t.id
    LEFT JOIN swartz.textbooks b ON b.id=bq.book_id AND b.project_id=root.project_id
    LEFT JOIN swartz.runs active ON active.thread_id=t.id AND active.status IN ('running','cancelling')
    LEFT JOIN swartz.current_messages q ON (t.source_thread_id IS NOT NULL OR b.id IS NOT NULL OR nq.thread_id IS NOT NULL)
        AND q.thread_id=t.id AND q.is_first AND q.kind='user'
    WHERE t.deleted_at IS NULL AND root.deleted_at IS NULL AND t.owner_id=";

/// All detail and list queries start from the same live, owner-scoped projection.
fn thread_query(user: Uuid, identity: &'static str) -> QueryBuilder<'static, Postgres> {
    let mut query = QueryBuilder::new("SELECT ");
    query.push(identity).push(THREAD_VIEW).push_bind(user);
    query
}

/// The sidebar, related list and source answer use different thread relationships.
pub enum ThreadList {
    /// Main conversations across all live projects when no filter is supplied.
    Roots,
    /// Main conversations belonging to this project.
    Project(Uuid),
    /// Dedicated root discussions in a book still attached to their project.
    Textbook(Uuid),
    /// All descendants of the supplied root, independent of depth.
    Related(Uuid),
    /// Discussions and their replies grouped by the original section in this project.
    Section(Uuid, Uuid),
    /// Discussions and their replies attached to an owned Library note.
    Note(Uuid, Uuid),
    /// Only direct branches of a source thread, optionally for one answer.
    Children(Uuid, Option<Uuid>),
}

/// Apply provenance and keyset filters in PostgreSQL. The complete timeline
/// requests all direct children, while list endpoints supply a page size.
pub async fn list(
    db: impl sqlx::PgExecutor<'_>,
    user: Uuid,
    scope: ThreadList,
    before: Option<(DateTime<Utc>, Uuid)>,
    limit: Option<i64>,
) -> Result<Vec<Value>> {
    let mut query = thread_query(
        user,
        if matches!(scope, ThreadList::Textbook(_)) {
            DISCUSSION_IDENTITY
        } else {
            THREAD_IDENTITY
        },
    );
    match scope {
        ThreadList::Roots | ThreadList::Project(_) => {
            // Document discussions open as main chats. Their quotations describe
            // provenance, while only actual child threads belong in the side pane.
            query.push(" AND t.id=t.root_thread_id");
            if let ThreadList::Project(id) = scope {
                query.push(" AND t.project_id=").push_bind(id);
            }
        }
        ThreadList::Textbook(book) => {
            query.push(" AND b.id=").push_bind(book);
        }
        ThreadList::Note(project, note) => {
            query.push(" AND root.project_id=").push_bind(project)
              .push(" AND EXISTS (SELECT FROM swartz.note_quotes x JOIN swartz.notes n ON n.id=x.note_id WHERE x.thread_id=root.id AND n.owner_id=t.owner_id AND n.deleted_at IS NULL AND x.note_id=").push_bind(note).push(")");
        }
        ThreadList::Section(project, section) => {
            query.push(" AND root.project_id=").push_bind(project)
              .push(" AND EXISTS (SELECT FROM swartz.textbook_quotes x JOIN swartz.textbooks book ON book.id=x.book_id WHERE x.thread_id=root.id AND book.project_id=root.project_id AND x.section_id=").push_bind(section).push(")");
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
        .fetch_all(db)
        .await?
        .into_iter()
        .map(ThreadView::into_public)
        .collect()
}
/// Return a thread's readable identity and current active run.
pub async fn view(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Value> {
    thread_query(user, THREAD_IDENTITY)
        .push(" AND t.id=")
        .push_bind(id)
        .build_query_as::<ThreadView>()
        .fetch_optional(pool)
        .await?
        .ok_or(Error::NotFound)?
        .into_public()
}
/// Backfill old answers through the same Markdown renderer as live requests.
/// A completed row never needs to be parsed again, even when its quote is ambiguous.
pub(super) async fn backfill_ranges(db: &mut PgConnection) -> Result<()> {
    let rows = sqlx::query_as::<_, (Uuid, String, Value)>(
        "SELECT t.id, t.selected_text, m.native_message FROM swartz.threads t
         JOIN swartz.messages m ON m.thread_id=t.source_thread_id AND m.id=t.source_message_id
         WHERE t.source_ranges IS NULL AND t.selected_text IS NOT NULL",
    )
    .fetch_all(&mut *db)
    .await?;
    for (id, quote, native) in rows {
        let answer = display_text(native, None)?;
        let ranges = infer_ranges(&answer, &quote);
        sqlx::query(
            "UPDATE swartz.threads SET source_ranges=$2 WHERE id=$1 AND source_ranges IS NULL",
        )
        .bind(id)
        .bind(sqlx::types::Json(ranges))
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

/// Insert a root or child thread with its complete fixed prefix in one row.
/// Root threads must supply their live destination project; subthreads pass `None`
/// and inherit membership through `root_thread_id`.
pub async fn insert(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    project: Option<Uuid>,
    source: Option<(&Thread, Uuid, &str, &[SourceRange])>,
    history: Value,
) -> Result<()> {
    let (root, source_id, message, text, ranges) = match source {
        Some((t, m, text, ranges)) => (
            t.root_thread_id,
            Some(t.id),
            Some(m),
            Some(text),
            Some(sqlx::types::Json(ranges)),
        ),
        None => (id, None, None, None, None),
    };
    sqlx::query("INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id,source_thread_id,source_message_id,selected_text,inherited_messages,source_ranges) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
        .bind(id).bind(user).bind(title).bind(project).bind(root).bind(source_id).bind(message).bind(text).bind(history).bind(ranges).execute(db).await?;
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
/// Freeze the discussion through the selected assistant text of a successful run.
/// An intermediate message also issued tools. End the branch with its public
/// prose so the child inherits neither unanswered calls nor the later replies.
pub async fn branch_history(
    db: &mut PgConnection,
    thread: &Thread,
    message: Uuid,
) -> Result<Vec<Arc<Message>>> {
    let (seq, intermediate): (i64, Option<Value>) = sqlx::query_as(
        "SELECT m.seq, CASE WHEN m.id<>r.result_message_id THEN m.native_message END
         FROM swartz.current_messages m JOIN swartz.runs r ON r.id=m.run_id AND r.thread_id=m.thread_id
         WHERE m.thread_id=$1 AND m.id=$2 AND m.kind='assistant' AND r.status='succeeded'",
    )
    .bind(thread.id)
    .bind(message)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::Conflict("source_not_completed"))?;
    if let Some(native) = intermediate {
        let mut prefix = history(db, thread, seq - 1).await?;
        prefix.push(Arc::new(Message::assistant(display_text(native, None)?)));
        Ok(prefix)
    } else {
        history(db, thread, seq).await
    }
}
/// Load the visible question and its frozen context for a retry or a text edit.
/// Interventions and retired questions cannot start a replacement turn.
pub(crate) async fn question_input(
    db: &mut PgConnection,
    thread: &Thread,
    question: Uuid,
) -> Result<(Message, Vec<Arc<Message>>, i64, bool)> {
    let (seq, first): (i64, bool) = sqlx::query_as(
        "SELECT seq,is_first FROM swartz.current_messages
         WHERE thread_id=$1 AND id=$2 AND kind='user' AND NOT (native_message ? 'steer')",
    )
    .bind(thread.id)
    .bind(question)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::Conflict("question_changed"))?;
    let mut history = history(db, thread, seq).await?;
    let prompt = history.pop().ok_or(Error::Conflict("session_incomplete"))?;
    Ok((Arc::unwrap_or_clone(prompt), history, seq, first))
}

/// Recover reference labels and the original reading context without fetching
/// mutable documents again. Retries share their source question's snapshot.
pub(crate) async fn question_snapshot(
    db: &mut PgConnection,
    question: Uuid,
) -> Result<crate::models::conversation::RunInput> {
    let input: Value = sqlx::query_scalar(
        "SELECT request_snapshot FROM swartz.runs WHERE user_message_id=$1 LIMIT 1",
    )
    .bind(question)
    .fetch_optional(db)
    .await?
    .ok_or(Error::Conflict("question_changed"))?;
    Ok(serde_json::from_value(input).map_err(anyhow::Error::from)?)
}

/// Retire the old suffix under the thread lock. Terminal status prevents late
/// worker checkpoints and answers from being appended to the replacement.
/// Signal the returned worker only after the new admission commits.
pub(crate) async fn replace_suffix(
    db: &mut PgConnection,
    thread: &Thread,
    from: i64,
    replacement: Uuid,
) -> Result<Option<Uuid>> {
    sqlx::query(
        "UPDATE swartz.messages SET replaced_by=$4 WHERE thread_id=$1
         AND seq >= $2 AND seq < $3 AND replaced_by IS NULL",
    )
    .bind(thread.id)
    .bind(from)
    .bind(thread.next_seq)
    .bind(replacement)
    .execute(&mut *db)
    .await?;
    Ok(sqlx::query_scalar(
        "UPDATE swartz.runs SET status='cancelled',finished_at=now(),revision=revision+1,
            checkpoint=NULL,in_flight=false,questions='{}'
         WHERE thread_id=$1 AND status IN ('running','cancelling') RETURNING id",
    )
    .bind(thread.id)
    .fetch_optional(db)
    .await?)
}

/// Combine the frozen parent prefix with the owner's completed Rig history.
pub(crate) async fn history(
    db: &mut PgConnection,
    thread: &Thread,
    through: i64,
) -> Result<Vec<Arc<Message>>> {
    let mut messages: Vec<Arc<Message>> =
        serde_json::from_value(thread.inherited_messages.clone()).map_err(anyhow::Error::from)?;
    messages.extend(super::sessions::history(db, thread.id, through).await?);
    rig::conversation::pairing::validate(&messages).map_err(anyhow::Error::from)?;
    Ok(messages)
}

/// Set or clear the owner's vote on one saved assistant message. A successful
/// run can contain separate answers before and after a learner's reply.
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
           AND r.thread_id = t.id AND r.id = m.run_id AND r.status = 'succeeded'",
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

/// Give an explicit learning request the recent exchanges and any topic-specific
/// learner work observed in those turns. Only live discussions in this project
/// qualify. Goal suggestions include more learner questions, keeping just five full exchanges.
/// The textbook author never receives this conversational history.
pub(crate) async fn recent_discussions(
    db: impl sqlx::PgExecutor<'_>,
    project: Uuid,
    user: Uuid,
    run: Uuid,
    for_goal: bool,
) -> Result<Vec<Value>> {
    let rows: Vec<(Value, Vec<Value>, Option<Value>)> = sqlx::query_as(
        "SELECT q.native_message, ARRAY(SELECT m.native_message FROM swartz.messages m
           WHERE m.thread_id=r.thread_id AND m.run_id=r.id AND m.kind='assistant' ORDER BY m.seq),
           (SELECT jsonb_object_agg(l.node_id, l.evidence) FROM swartz.learning_links l
            WHERE l.project_id=$1 AND l.run_id=r.id AND l.evidence IS NOT NULL)
         FROM swartz.runs r
         JOIN swartz.threads t ON t.id=r.thread_id
         JOIN swartz.threads root ON root.id=t.root_thread_id
         JOIN swartz.current_messages q ON q.id=r.user_message_id
         WHERE root.project_id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL
         AND r.status='succeeded' AND r.finished_at < (SELECT started_at FROM swartz.runs WHERE id=$3)
         ORDER BY r.finished_at DESC, r.id DESC LIMIT $4",
    ).bind(project).bind(user).bind(run).bind(if for_goal {20_i64}else{5}).fetch_all(db).await?;
    let mut discussions = Vec::new();
    for (i, (q, a, evidence)) in rows.into_iter().enumerate().rev() {
        if i >= 5 {
            discussions.push(json!({"question":preview_text(&display_text(q,None)?,400)}));
            continue;
        }
        let mut discussion = json!({"question":preview_text(&display_text(q,None)?,400),
            "answer":preview_text(&answer_text(a)?,900)});
        if let Some(evidence) = evidence {
            discussion["evidenceByTopic"] = evidence;
        }
        discussions.push(discussion);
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

/// Project only visible text. In particular a tool answer is a User message
/// in the wire protocol but must never become part of a question preview.
fn public_text(message: &Message) -> String {
    match message {
        Message::Assistant(answer) => answer.text(),
        Message::User { content } => match content.first() {
            Some(UserContent::Text(text)) => text.text().to_owned(),
            Some(UserContent::ToolResult(_)) => String::new(),
            _ => message.rag_text().unwrap_or_default(),
        },
        _ => message.rag_text().unwrap_or_default(),
    }
}

/// Legacy rows contain native messages. New rows hold text only; their
/// protocol content, attachments and tool arguments live in the session log.
pub(crate) fn display_text(native: Value, quote: Option<&str>) -> Result<String> {
    let mut text = if let Some(text) = native.get("displayText").and_then(Value::as_str) {
        text.to_owned()
    } else {
        public_text(&serde_json::from_value(native).map_err(anyhow::Error::from)?)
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
                CASE WHEN m.is_first THEN coalesce(t.selected_text,(SELECT quote FROM swartz.textbook_quotes WHERE thread_id=t.id),(SELECT quote FROM swartz.note_quotes WHERE thread_id=t.id)) END, m.helpful
         FROM swartz.current_messages m
         JOIN swartz.threads t ON t.id=m.thread_id
         LEFT JOIN swartz.runs r ON r.id=m.run_id
         WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL
            AND ((m.kind='user' AND NOT (m.native_message ? 'steer')) OR m.id=r.result_message_id) ORDER BY m.seq",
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
        'files',coalesce(r.request_snapshot->'files','[]'::jsonb),
        'mentions', r.request_snapshot->'mentions',
        'textbook', r.request_snapshot->'textbook',
        'id', r.id, 'threadId', r.thread_id, 'userMessageId', r.user_message_id,
        'connectionId', r.request_snapshot->>'connectionId', 'modelId', r.request_snapshot->>'modelId',
        'retryOf', r.retry_of, 'status', r.status, 'partialOutput', r.partial_output,
        'questions', r.questions,
        'leadInFeedback', coalesce(jsonb_object_agg(m.id, m.helpful)
            FILTER (WHERE m.helpful IS NOT NULL), '{}'::jsonb),
        'revision', r.revision, 'resultMessageId', r.result_message_id, 'errorCode', r.error_code,
        'canRetry', r.status = 'failed' AND r.answer_generated IS FALSE AND NOT EXISTS (
            SELECT 1 FROM swartz.runs x
            WHERE x.thread_id = r.thread_id AND (
                x.status IN ('running', 'cancelling') OR
                (x.user_message_id = r.user_message_id AND x.status = 'succeeded')
            )
        )
    ), coalesce(jsonb_agg(jsonb_build_array(m.id, m.native_message) ORDER BY m.seq)
        FILTER (WHERE m.protocol_version=1), '[]'::jsonb),
        coalesce(array_agg(m.id ORDER BY m.seq)
        FILTER (WHERE m.protocol_version=2 AND NOT (m.native_message ? 'steer')
            AND m.native_message->>'displayText' ~ '[^[:space:]]'), '{}')
    FROM swartz.runs r
    LEFT JOIN swartz.messages m ON m.thread_id=r.thread_id AND m.run_id=r.id
        AND m.kind='assistant' AND m.id<>r.result_message_id
    WHERE r.thread_id = $1 AND (r.id = $2 OR ($2::uuid IS NULL AND EXISTS (
        SELECT FROM swartz.current_messages q WHERE q.id=r.user_message_id)))
    GROUP BY r.id
    ORDER BY r.started_at, r.id";

/// Read intermediate turns alongside each run without sending protocol blocks to the browser.
type RunView = (Value, sqlx::types::Json<Vec<(Uuid, Message)>>, Vec<Uuid>);

/// A single model turn can dispatch several tools. Show only its public text
/// before the first of those tools, using the same positions as the live stream.
fn public_run((mut view, sqlx::types::Json(turns), ids): RunView) -> Value {
    // New runs persist one lead-in per nonempty intermediate assistant turn.
    // Tool positions can skip numbers (batches) and JSON object order is not chronological.
    if let Some(texts) = view["leadIns"].as_object() {
        let mut positions: Vec<_> = texts
            .keys()
            .filter_map(|key| key.parse::<usize>().ok())
            .collect();
        positions.sort_unstable();
        for (position, id) in positions.into_iter().zip(ids) {
            view["leadInMessageIds"][position.to_string()] = json!(id);
        }
    }
    let mut position = 0;
    for (id, message) in turns {
        if let Message::Assistant(turn) = message {
            let calls = turn.tool_calls().count();
            let text = turn.text();
            if calls > 0 && !text.trim().is_empty() {
                view["leadIns"][position.to_string()] = Value::String(text);
                view["leadInMessageIds"][position.to_string()] = json!(id);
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
/// Keep stable Swartz UUIDs and sequence numbers for feedback, quotations and
/// books. Version two rows are display projections, never model history.
async fn index_message(
    db: &mut PgConnection,
    thread: Uuid,
    seq: i64,
    message: &Message,
    run: Option<Uuid>,
    steer: bool,
) -> Result<Uuid> {
    let kind = match (run, message) {
        (None, _) => "user",
        (_, Message::Assistant(_)) => "assistant",
        _ => "tool",
    };
    let id = Uuid::new_v4();
    let mut projection = json!({"displayText":public_text(message)});
    if steer {
        // These passages are already placed inside the run by its activity.
        projection["steer"] = json!(true);
    }
    sqlx::query(
        "INSERT INTO swartz.messages(id,thread_id,seq,kind,native_message,protocol_version,run_id)
        VALUES($1,$2,$3,$4,$5,2,$6)",
    )
    .bind(id)
    .bind(thread)
    .bind(seq)
    .bind(kind)
    .bind(projection)
    .bind(run)
    .execute(db)
    .await?;
    Ok(id)
}

/// A retry reuses this row and never appends a second user prompt.
pub(crate) async fn question(
    db: &mut PgConnection,
    thread: &Thread,
    prompt: &Message,
) -> Result<Uuid> {
    super::sessions::append(
        db,
        thread.id,
        thread.next_seq,
        &[Arc::new(prompt.clone())],
        None,
    )
    .await?;
    index_message(db, thread.id, thread.next_seq, prompt, None, false).await
}

/// Keep the SDK log and its relational projections at the same sequence in
/// the caller's transaction. A partial tool batch can have only an aside.
pub(crate) async fn append_turn(
    db: &mut PgConnection,
    thread: &Thread,
    run: Uuid,
    messages: &[Arc<Message>],
    aside: Option<rig::conversation::Aside>,
) -> Result<Option<Uuid>> {
    let steer = aside.as_ref().is_some_and(|a| a.kind == "swartz.steer");
    super::sessions::append(db, thread.id, thread.next_seq, messages, aside).await?;
    let mut next = thread.next_seq;
    let mut answer = None;
    for (i, message) in messages.iter().enumerate() {
        // Rig may also close a tool batch with a user-role result. Only the
        // final prompt in a steer is a new learner message.
        let prompt = steer && i + 1 == messages.len();
        let id = index_message(
            db,
            thread.id,
            next,
            message,
            (!prompt).then_some(run),
            steer,
        )
        .await?;
        if matches!(message.as_ref(), Message::Assistant(_)) {
            answer = Some(id);
        }
        next += 1;
    }
    if next != thread.next_seq {
        advance(db, thread.id, next, None).await?;
    }
    Ok(answer)
}

/// Advance message allocation and derive a first-question title without model calls.
pub async fn advance(
    db: &mut PgConnection,
    thread: Uuid,
    next: i64,
    title: Option<&str>,
) -> Result<()> {
    sqlx::query("UPDATE swartz.threads SET next_seq=$2,updated_at=now(),title=CASE WHEN NOT title_is_custom AND $3::text IS NOT NULL THEN $3 ELSE title END WHERE id=$1").bind(thread).bind(next).bind(title).execute(db).await?;
    Ok(())
}
/// A single admitted attempt binds an input snapshot to one question and idempotency key.
pub(crate) struct Admission<'a> {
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
    /// Model selection and attachment names, without credentials or transcript copies.
    pub input: Value,
    /// Even a crash before the worker starts leaves the admitted attempt resumable.
    pub checkpoint: Checkpoint,
}
/// Atomically admit a run with the user's fixed nonsecret model input.
pub(crate) async fn admit(db: &mut PgConnection, admission: &Admission<'_>) -> Result<()> {
    let Admission {
        thread,
        id,
        question,
        key,
        fingerprint,
        retry,
        input,
        checkpoint,
    } = admission;
    sqlx::query("INSERT INTO swartz.runs(id,thread_id,user_message_id,request_key,request_fingerprint,retry_of,status,request_snapshot,checkpoint) VALUES($1,$2,$3,$4,$5,$6,'running',$7,$8)").bind(id).bind(thread).bind(question).bind(key).bind(fingerprint).bind(retry).bind(input).bind(checkpoint.encode()?).execute(db).await?;
    Ok(())
}
/// Publish the final activity with the saved answer ID and whether its textbook job
/// was actually queued. Both operations commit with the terminal run status.
pub async fn finish(
    db: &mut PgConnection,
    id: Uuid,
    status: &str,
    generated: Option<bool>,
    result: Option<(Uuid, bool)>,
    outcome: &Outcome,
    error: Option<&str>,
) -> Result<f64> {
    let queued = result.is_some_and(|(_, queued)| queued);
    let result = result.map(|(id, _)| id);
    let mut activity = outcome.live_activity();
    let mut profile_saved = false;
    let mut personal_saved = false;
    let saved = if let Some((project, items)) = &outcome.learning {
        // The exchange can outlive its original project membership. Lock the root
        // before attributing it. A move or cancellation preserves the answer's
        // actual outcome without recording a lesson against the wrong project.
        let saved = result.is_some()
            && (!items.is_empty()
                || outcome.profile.is_some()
                || outcome.personal_profile.is_some())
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
        // A concurrent settings edit wins without discarding the learner's answer.
        if saved && let Some((user, previous, profile)) = &outcome.personal_profile {
            personal_saved = sqlx::query(
                "UPDATE swartz.users SET learner_profile=$2 WHERE id=$1 AND learner_profile=$3",
            )
            .bind(user)
            .bind(profile)
            .bind(previous)
            .execute(&mut *db)
            .await?
            .rows_affected()
                == 1;
        }
        if saved && let Some((previous, profile)) = &outcome.profile {
            profile_saved=sqlx::query("UPDATE swartz.projects SET background=$2 WHERE id=$1 AND background=$3 AND deleted_at IS NULL")
            .bind(project).bind(profile).bind(previous).execute(&mut *db).await?.rows_affected()==1;
        }
        if saved && !items.is_empty() {
            super::learning::record(db, *project, id, items).await?;
        }
        saved
    } else {
        false
    };
    // Interrupted attempts also settle pending links. Rig's tool result stays
    // exactly as the model received it, only the public activity changes.
    if let Some(tools) = activity["tools"].as_array_mut() {
        for tool in tools.iter_mut().filter(|t| t["status"] == "completed") {
            let status = match tool["name"].as_str() {
                Some("update_learner_profile") => {
                    // The two scopes commit independently. Older calls have no scope.
                    let personal = tool["input"]
                        .as_str()
                        .and_then(|input| serde_json::from_str::<Value>(input).ok())
                        .is_some_and(|args| args["scope"] == "personal");
                    if (personal && personal_saved) || (!personal && profile_saved) {
                        "saved"
                    } else {
                        "not_saved"
                    }
                }
                Some("record_learning") => {
                    if saved {
                        "linked"
                    } else {
                        "not_saved"
                    }
                }
                Some("request_textbook_revision") => {
                    if queued {
                        "queued"
                    } else {
                        "not_submitted"
                    }
                }
                _ => continue,
            };
            tool["output"] = Value::String(json!({"status":status}).to_string());
        }
    }
    // Return database wall time, including pre-restart time and pauses.
    let seconds = sqlx::query_scalar("UPDATE swartz.runs SET status=$2,answer_generated=$3,result_message_id=$4,partial_output=$5,error_code=$6,activity=$7,finished_at=now(),revision=greatest(revision,$8)+1,checkpoint=NULL,in_flight=false,questions='{}' WHERE id=$1 RETURNING extract(epoch FROM finished_at-started_at)::float8").bind(id).bind(status).bind(generated).bind(result).bind(if result.is_some() {json!([])} else {json!([outcome.text])}).bind(error).bind(activity).bind(outcome.revision).fetch_one(db).await?;
    Ok(seconds)
}
/// Resume material is private to the driver and is never serialized as a run view.
#[derive(sqlx::FromRow)]
pub(crate) struct Execution {
    /// Decode only after finding a resumable checkpoint. A pre-upgrade
    /// attempt may have a different request format and no safe continuation.
    pub input: Value,
    /// The serialized Rig machine, absent for terminal and pre-migration runs.
    pub checkpoint: Option<Vec<u8>>,
    /// Frozen requests awaiting user input, not owned by a browser or task.
    pub questions: Value,
    /// Latest committed display data for this execution.
    pub activity: Value,
    /// A partial provider response may be shown after interruption.
    pub partial_output: Value,
    /// Monotonic display ordering across restarts.
    pub revision: i64,
    /// The durable cancellation flag takes precedence over a resume.
    pub status: String,
    /// A crash after dispatch could have incurred a charge.
    pub in_flight: bool,
    /// Definite generation prevents retry of a partially executed run.
    pub answer_generated: Option<bool>,
}

impl Execution {
    /// Restore the display independently of Rig's private model and tool protocol.
    pub(crate) fn output(&self) -> Result<Outcome> {
        Ok(Outcome {
            revision: self.revision,
            generated: self.answer_generated,
            activity: serde_json::from_value(self.activity.clone()).map_err(anyhow::Error::from)?,
            lead_ins: self
                .activity
                .get("leadIns")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(anyhow::Error::from)?
                .unwrap_or_default(),
            text: self.partial_output[0]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            ..Default::default()
        })
    }

    /// Old running attempts have no safe resume point and must not be replayed.
    pub(crate) fn restore(&self) -> Result<Checkpoint> {
        Checkpoint::decode(
            self.checkpoint
                .as_deref()
                .ok_or(Error::Conflict("interrupted"))?,
        )
    }
}

/// A replying client acquires this lock after the thread lock. Readers in
/// the single background executor do not hold it during external requests.
pub(crate) async fn execution(db: &mut PgConnection, key: RunKey, lock: bool) -> Result<Execution> {
    let mut sql = String::from(
        "SELECT request_snapshot AS input,checkpoint,questions,activity,
        partial_output,revision,status,in_flight,answer_generated FROM swartz.runs
        WHERE thread_id=$1 AND id=$2",
    );
    if lock {
        sql.push_str(" FOR UPDATE");
    }
    sqlx::query_as(&sql)
        .bind(key.thread)
        .bind(key.id)
        .fetch_optional(db)
        .await?
        .ok_or(Error::NotFound)
}

/// Commit the new position and display data together. A deletion that won the
/// thread lock prevents the caller from starting another provider request.
/// Return false on a replay of a committed revision, including a lost COMMIT
/// acknowledgement. The caller must not append the same messages twice.
pub(crate) async fn checkpoint(
    db: &mut PgConnection,
    id: Uuid,
    checkpoint: &Checkpoint,
    outcome: &Outcome,
    in_flight: bool,
    questions: &Value,
) -> Result<bool> {
    let saved = sqlx::query(
        "UPDATE swartz.runs SET checkpoint=$2,activity=$3,partial_output=$4,
        revision=$5,in_flight=$6,questions=$7,answer_generated=$8
        WHERE id=$1 AND status='running' AND revision<$5",
    )
    .bind(id)
    .bind(checkpoint.encode()?)
    .bind(outcome.live_activity())
    .bind(json!([outcome.text]))
    .bind(outcome.revision)
    .bind(in_flight)
    .bind(questions)
    .bind(outcome.generated)
    .execute(&mut *db)
    .await?;
    if saved.rows_affected() == 1 {
        return Ok(true);
    }
    let accepted: bool = sqlx::query_scalar(
        "SELECT status='running' AND revision >= $2 FROM swartz.runs WHERE id=$1",
    )
    .bind(id)
    .bind(outcome.revision)
    .fetch_one(db)
    .await?;
    if accepted {
        Ok(false)
    } else {
        Err(Error::Conflict("execution_changed"))
    }
}

/// Lock a stable subtree, soft-delete it and request cancellation under the same transaction.
pub async fn delete_tree(db: &mut PgConnection, id: Uuid) -> Result<Vec<Uuid>> {
    let ids:Vec<Uuid>=sqlx::query_scalar("WITH RECURSIVE scope AS (SELECT id FROM swartz.threads WHERE id=$1 UNION ALL SELECT t.id FROM swartz.threads t JOIN scope s ON t.source_thread_id=s.id) SELECT t.id FROM swartz.threads t JOIN scope s ON t.id=s.id ORDER BY t.id FOR UPDATE OF t").bind(id).fetch_all(&mut *db).await?;
    sqlx::query("UPDATE swartz.threads SET deleted_at=now(),updated_at=now() WHERE id=ANY($1) AND deleted_at IS NULL").bind(&ids).execute(&mut *db).await?;
    Ok(sqlx::query_scalar("UPDATE swartz.runs SET status='cancelling' WHERE thread_id=ANY($1) AND status IN ('running','cancelling') RETURNING id").bind(&ids).fetch_all(db).await?)
}
/// Resume only under the process-wide advisory lock. The worker handles
/// cancelling, unavailable and in-flight attempts without replaying them.
pub(crate) async fn unfinished(pool: &PgPool) -> Result<Vec<RunKey>> {
    Ok(sqlx::query_as::<_, (Uuid, Uuid, Uuid)>(
        "SELECT t.owner_id,r.thread_id,r.id
        FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        WHERE r.status IN ('running','cancelling') ORDER BY r.started_at",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(|(user, thread, id)| RunKey { user, thread, id })
    .collect())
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
    project: Uuid,
) -> Result<()> {
    sqlx::query("UPDATE swartz.threads SET project_id=$3 WHERE owner_id=$1 AND id=$2 AND id=root_thread_id AND deleted_at IS NULL")
        .bind(user).bind(root).bind(project).execute(db).await?;
    Ok(())
}
