//! Thread, message and run persistence; all live reads enforce the owning thread's visibility.
use crate::models::{Error, Result, conversation::passage_prefix};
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
        "SELECT id,owner_id,root_thread_id,source_thread_id,source_message_id,selected_text,inherited_messages,next_seq,deleted_at FROM swartz.threads WHERE owner_id=$1 AND id=$2 {} {}",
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

/// Use the same live identity for links, tabs and lists. The project belongs to
/// the root, but each thread has its own execution slot.
const THREAD_VIEW: &str = "
    SELECT jsonb_build_object(
        'id', t.id, 'title', t.title, 'rootThreadId', t.root_thread_id,
        'sourceThreadId', t.source_thread_id, 'sourceMessageId', t.source_message_id,
        'selectedText', t.selected_text, 'createdAt', t.created_at, 'updatedAt', t.updated_at,
        'projectId', root.project_id, 'activeRunId', active.id, 'activeRunStatus', active.status
    )
    FROM swartz.threads t
    JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
    LEFT JOIN swartz.runs active ON active.thread_id=t.id AND active.status IN ('running','cancelling')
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
    Ok(query.build_query_scalar().fetch_all(pool).await?)
}
/// Return a thread's readable identity and current active run.
pub async fn view(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Value> {
    thread_query(user)
        .push(" AND t.id=")
        .push_bind(id)
        .build_query_scalar()
        .fetch_optional(pool)
        .await?
        .ok_or(Error::NotFound)
}
/// Insert a root or child thread with its complete fixed prefix in one row.
pub async fn insert(
    db: &mut PgConnection,
    user: Uuid,
    id: Uuid,
    title: &str,
    source: Option<(&Thread, Uuid, &str)>,
    history: Value,
) -> Result<()> {
    let (root, source_id, message, text) = match source {
        Some((t, m, text)) => (t.root_thread_id, Some(t.id), Some(m), Some(text)),
        None => (id, None, None, None),
    };
    sqlx::query("INSERT INTO swartz.threads(id,owner_id,title,root_thread_id,source_thread_id,source_message_id,selected_text,inherited_messages) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(id).bind(user).bind(title).bind(root).bind(source_id).bind(message).bind(text).bind(history).execute(db).await?;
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
/// Read rendered messages through a live owned thread, keeping hidden inherited context server-side.
pub async fn messages(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Vec<Value>> {
    let records =
        sqlx::query_as::<_, (Uuid, i64, String, Value, Option<Uuid>, bool, Option<String>)>(
            "SELECT m.id, m.seq, m.kind, m.native_message, m.run_id,
                coalesce(r.status='succeeded' AND r.result_message_id=m.id, false),
                CASE WHEN m.seq=1 THEN t.selected_text END
         FROM swartz.messages m
         JOIN swartz.threads t ON t.id=m.thread_id
         LEFT JOIN swartz.runs r ON r.id=m.run_id
         WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL ORDER BY m.seq",
        )
        .bind(id)
        .bind(user)
        .fetch_all(pool)
        .await?;
    records
        .into_iter()
        .map(|(id, seq, kind, native, run, can_branch, quote)| {
            let message: rig::message::Message =
                serde_json::from_value(native).map_err(anyhow::Error::from)?;
            let text = match &message {
                rig::message::Message::Assistant(answer) => answer.text(),
                _ => message.rag_text().unwrap_or_default(),
            };
            // The origin is already visible above the conversation. Keep the
            // complete native message in history for retries and nested forks.
            let display = quote
                .as_deref()
                .and_then(|quote| text.strip_prefix(&passage_prefix(quote)))
                .unwrap_or(&text);
            Ok(json!({
                "id":id, "seq":seq, "kind":kind, "text":display,
                "runId":run, "canBranch":can_branch
            }))
        })
        .collect()
}
/// Return the non-secret routing pair so a reopened thread can offer its last model.
/// Only an unanswered failure with no conflicting attempt is eligible for retry.
const RUN_VIEW: &str = "
    SELECT jsonb_build_object(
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
    )
    FROM swartz.runs r
    WHERE r.thread_id = $1 AND ($2::uuid IS NULL OR r.id = $2)
    ORDER BY r.started_at, r.id";

/// Read all runs for one timeline so failures remain attached to their original questions.
pub async fn run_views(pool: &PgPool, thread: Uuid) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar(RUN_VIEW)
        .bind(thread)
        .bind(None::<Uuid>)
        .fetch_all(pool)
        .await?)
}

/// Read a single run within the caller's authorized thread without loading the entire timeline.
pub async fn run_view(pool: &PgPool, thread: Uuid, id: Uuid) -> Result<Value> {
    sqlx::query_scalar(RUN_VIEW)
        .bind(thread)
        .bind(id)
        .fetch_optional(pool)
        .await?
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
    partial: Value,
    error: Option<&str>,
) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET status=$2,answer_generated=$3,result_message_id=$4,partial_output=$5,error_code=$6,finished_at=now(),revision=revision+1 WHERE id=$1").bind(id).bind(status).bind(generated).bind(result).bind(partial).bind(error).execute(db).await?;
    Ok(())
}
/// Persist a coarse stream snapshot; do not overwrite an already finalized record.
pub async fn progress(pool: &PgPool, id: Uuid, text: &str, revision: i64) -> Result<()> {
    sqlx::query("UPDATE swartz.runs SET partial_output=$2,revision=greatest(revision,$3) WHERE id=$1 AND status IN ('running','cancelling')").bind(id).bind(json!([text])).bind(revision).execute(pool).await?;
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
