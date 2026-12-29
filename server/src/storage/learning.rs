//! Account learning preferences and project learning facts. All plan revisions
//! share the project lock with deletion.
use super::goals;
use crate::models::{
    Error, Result,
    goals::GoalRevision,
    learning::{Coverage, Draft, Learning, Plan, Progress},
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// Read only the authenticated learner's cross-project background.
pub(crate) async fn personal_profile(pool: &PgPool, user: Uuid) -> Result<String> {
    Ok(
        sqlx::query_scalar("SELECT learner_profile FROM swartz.users WHERE id=$1")
            .bind(user)
            .fetch_one(pool)
            .await?,
    )
}

/// An explicit account edit replaces the whole profile. Empty text forgets it.
pub(crate) async fn save_profile(pool: &PgPool, user: Uuid, profile: &str) -> Result<()> {
    sqlx::query("UPDATE swartz.users SET learner_profile=$2 WHERE id=$1")
        .bind(user)
        .bind(profile.trim())
        .execute(pool)
        .await?;
    Ok(())
}

/// Resolve the latest tree under a project lock held by the caller.
pub(super) async fn latest(
    db: &mut PgConnection,
    project: Uuid,
) -> Result<Option<(i64, Json<Plan>)>> {
    Ok(sqlx::query_as("SELECT version,plan FROM swartz.plan_revisions WHERE project_id=$1 ORDER BY version DESC LIMIT 1")
        .bind(project).fetch_optional(db).await?)
}

/// Read the planning context under the same project lock as the approved facts.
/// Only published IDs can be used in a learning draft. Project pending headings
/// from the manuscript so older proposals without an initial plan are visible too.
pub(crate) async fn current(pool: &PgPool, user: Uuid, project: Uuid) -> Result<(Learning, Value)> {
    let mut tx = pool.begin().await?;
    let learning = snapshot(&mut tx, user, project, true).await?;
    let planning = sqlx::query_scalar(
        "SELECT jsonb_build_object('maxLevels',p.outline_depth,'unapprovedDraft',
            CASE WHEN j.id IS NOT NULL THEN jsonb_build_object(
                'status',j.status,'title',j.proposal#>>'{manuscript,title}',
                'goal',j.proposal->>'initialGoal','overview',j.proposal#>>'{initialPlan,overview}',
                'headings',(SELECT jsonb_agg(jsonb_build_object(
                    'level',s->'level','title',s->'title') ORDER BY position)
                    FROM jsonb_array_elements(j.proposal#>'{manuscript,sections}')
                    WITH ORDINALITY AS sections(s,position))) END)
         FROM swartz.projects p LEFT JOIN swartz.textbooks b ON b.project_id=p.id
         LEFT JOIN swartz.textbook_jobs j ON j.book_id=b.id AND j.status IN ('proposed','deferred')
         WHERE p.id=$1",
    )
    .bind(project)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((learning, planning))
}

/// The home projection needs the same approved facts, without loading full assistant messages.
pub(super) async fn snapshot(
    db: &mut PgConnection,
    user: Uuid,
    project: Uuid,
    include_discussion: bool,
) -> Result<Learning> {
    let (focus, audience, personal_profile): (Option<Uuid>, String, String) = sqlx::query_as(
        "SELECT p.focus_id,p.background,u.learner_profile
         FROM swartz.projects p JOIN swartz.users u ON u.id=p.owner_id
         WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL FOR SHARE OF p",
    )
    .bind(user)
    .bind(project)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(Error::NotFound)?;
    let goal = goals::latest(db, project).await?;
    let (plan_version, plan) = latest(db, project).await?.map(|(v, p)| (v, p.0)).unzip();
    let ids: Vec<_> = plan
        .iter()
        .flat_map(|p| p.nodes.iter().filter_map(|n| n.id))
        .collect();
    let states=sqlx::query_scalar("SELECT coalesce(jsonb_object_agg(id,jsonb_build_object('progress',progress,'skipped',skipped)),'{}')
        FROM swartz.learning_nodes WHERE project_id=$1 AND id=ANY($2)")
        .bind(project).bind(ids).fetch_one(&mut *db).await?;
    let last_discussion = if let Some(node) = focus.filter(|_| include_discussion) {
        use crate::models::conversation::preview_text;
        let row:Option<(Value,Vec<Value>,Option<Value>)>=sqlx::query_as(
            "SELECT q.native_message,ARRAY(SELECT m.native_message FROM swartz.messages m
             WHERE m.thread_id=r.thread_id AND m.run_id=r.id AND m.kind='assistant' ORDER BY m.seq),
             l.evidence
             FROM swartz.learning_links l
             JOIN swartz.runs r ON r.id=l.run_id JOIN swartz.threads t ON t.id=r.thread_id
             JOIN swartz.threads root ON root.id=t.root_thread_id
             JOIN swartz.current_messages q ON q.id=r.user_message_id
             WHERE l.project_id=$1 AND l.node_id=$2 AND root.project_id=$1 AND t.owner_id=$3
             AND t.deleted_at IS NULL AND root.deleted_at IS NULL ORDER BY r.finished_at DESC LIMIT 1")
            .bind(project).bind(node).bind(user).fetch_optional(&mut *db).await?;
        if let Some((question, answer, evidence)) = row {
            Some(
                json!({"question":preview_text(&super::conversations::display_text(question,None)?,120),
                "answer":preview_text(&super::conversations::answer_text(answer)?,900),
                "evidence":evidence}),
            )
        } else {
            None
        }
    } else {
        None
    };
    let (edition, book_title) = super::textbooks::headline(db, project).await?.unzip();
    Ok(Learning {
        edition,
        book_title,
        personal_profile,
        audience,
        goal,
        plan_version,
        plan,
        focus,
        states,
        last_discussion,
    })
}

/// Read the original plan and its timestamp together for a restoration proposal.
pub(crate) async fn revision(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    version: i64,
) -> Result<(Plan, DateTime<Utc>)> {
    let (plan,created): (Json<Plan>,DateTime<Utc>) = sqlx::query_as(
        "SELECT r.plan,r.created_at FROM swartz.plan_revisions r JOIN swartz.projects p ON p.id=r.project_id
        WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND r.version=$3",
    )
    .bind(user)
    .bind(project)
    .bind(version)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok((plan.0, created))
}

/// Serialize project decisions before reading either head, including concurrent first writes.
pub(crate) async fn lock(db: &mut PgConnection, user: Uuid, project: Uuid) -> Result<()> {
    sqlx::query_scalar::<_,Uuid>("SELECT id FROM swartz.projects WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL FOR NO KEY UPDATE")
        .bind(user).bind(project).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Save exactly the approved preview and return only newly inserted revisions.
/// A stale member aborts the whole batch, even if the proposed content matches.
/// Check membership again because a root chat can move while a question is open.
pub(crate) async fn approve(
    tx: &mut PgConnection,
    user: Uuid,
    project: Uuid,
    thread: Uuid,
    draft: &Draft,
) -> Result<(Option<GoalRevision>, Option<i64>)> {
    lock(tx, user, project).await?;
    sqlx::query_scalar::<_,Uuid>("SELECT root.id FROM swartz.threads t JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE t.id=$1 AND t.owner_id=$2 AND root.project_id=$3 AND t.deleted_at IS NULL AND root.deleted_at IS NULL FOR SHARE OF root,t")
        .bind(thread).bind(user).bind(project).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    if draft.goal.is_some() && sqlx::query_scalar::<_,bool>(
        "SELECT t.source_thread_id IS NOT NULL OR EXISTS(SELECT FROM swartz.textbook_quotes q WHERE q.thread_id=t.id) OR EXISTS(SELECT FROM swartz.note_quotes n WHERE n.thread_id=t.id)
         FROM swartz.threads t WHERE t.id=$1").bind(thread).fetch_one(&mut *tx).await? {
        return Err(Error::Invalid("goal_requires_main_chat"));
    }
    let saved = save(tx, project, draft).await?;
    if saved.0.is_some() || saved.1.is_some() || draft.book_title.is_some() {
        super::textbooks::revise_learning(tx, project, draft, saved.0.is_some(), saved.1.is_some())
            .await?;
    }
    Ok(saved)
}

/// Commit the documents covered by the chat approval in its existing transaction.
async fn save(
    tx: &mut PgConnection,
    project: Uuid,
    draft: &Draft,
) -> Result<(Option<GoalRevision>, Option<i64>)> {
    let mut saved_goal = None;
    let mut saved_plan = None;
    if let Some(markdown) = &draft.goal {
        let goal = goals::append(tx, project, draft.goal_version, markdown).await?;
        if Some(goal.version) != draft.goal_version {
            saved_goal = Some(goal);
        }
    }
    if let Some(plan) = &draft.plan {
        let previous = latest(tx, project).await?;
        let version = previous.as_ref().map(|(v, _)| *v);
        if version != draft.plan_version {
            return Err(Error::VersionConflict(json!({"planVersion":version})));
        }
        if previous.as_ref().is_none_or(|(_, p)| &p.0 != plan) {
            saved_plan = Some(append_plan(tx, project, plan, version).await?);
        }
    }
    Ok((saved_goal, saved_plan))
}

/// Record one reading order and preserve learning facts by identity across moves.
pub(super) async fn append_plan(
    tx: &mut PgConnection,
    project: Uuid,
    plan: &Plan,
    version: Option<i64>,
) -> Result<i64> {
    let next = version.unwrap_or_default() + 1;
    let ids: Vec<_> = plan.nodes.iter().filter_map(|n| n.id).collect();
    sqlx::query("INSERT INTO swartz.learning_nodes(project_id,id) SELECT $1,unnest($2::uuid[]) ON CONFLICT DO NOTHING")
                .bind(project).bind(&ids).execute(&mut *tx).await?;
    sqlx::query(
                "WITH cleared AS (UPDATE swartz.projects SET focus_id=NULL WHERE id=$1 AND NOT (focus_id=ANY($2)) RETURNING id)
                 INSERT INTO swartz.study_events(project_id,kind) SELECT id,'focus' FROM cleared",
            )
            .bind(project)
            .bind(&ids)
            .execute(&mut *tx)
            .await?;
    sqlx::query("INSERT INTO swartz.plan_revisions(project_id,version,plan) VALUES($1,$2,$3)")
        .bind(project)
        .bind(next)
        .bind(Json(plan))
        .execute(&mut *tx)
        .await?;
    Ok(next)
}

/// Commit links, observations and explanation progress only with a saved answer.
/// An observation stays on its source link. It never changes the topic's progress.
/// Stable IDs retain their history even when a later revision removes a topic.
pub(crate) async fn record(
    db: &mut PgConnection,
    project: Uuid,
    run: Uuid,
    items: &[Coverage],
) -> Result<()> {
    for item in items {
        sqlx::query(
            "INSERT INTO swartz.learning_links(project_id,node_id,run_id,next_question,evidence)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
        )
        .bind(project)
        .bind(item.id)
        .bind(run)
        .bind(
            item.next_question
                .as_deref()
                .map(str::trim)
                .filter(|q| !q.is_empty()),
        )
        .bind(item.evidence.as_ref().map(Json))
        .execute(&mut *db)
        .await?;
        if let Some(progress) = &item.progress {
            let status = match progress {
                Progress::Explaining => "explaining",
                Progress::Explained => "explained",
            };
            sqlx::query("UPDATE swartz.learning_nodes SET progress=$3 WHERE project_id=$1 AND id=$2 AND progress<>'explained'")
                .bind(project).bind(item.id).bind(status).execute(&mut *db).await?;
        }
    }
    Ok(())
}

/// A single successful exchange, independent of chat titles, subsequent renames and failed runs.
#[derive(sqlx::FromRow)]
pub(crate) struct LastTurn {
    /// Live thread containing the question, including branches.
    pub thread: Uuid,
    /// UTC completion time used for the return interval.
    pub finished_at: DateTime<Utc>,
    /// Public message projection, decoded with the chat reader.
    pub question: Value,
    /// Quoted source to strip from the first turn.
    pub quote: Option<String>,
    /// Topic IDs linked by the teaching tool, in this project only.
    pub topics: Vec<Uuid>,
    /// A proposed exercise is obsolete after a change to either learning document.
    pub suggestion: Option<String>,
}

/// Take one indexed candidate per thread before fetching message content. A project move
/// changes membership immediately. Keep deleted threads and other owners out of the result.
pub(crate) async fn resume(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
) -> Result<(Learning, Option<LastTurn>)> {
    let mut tx = pool.begin().await?;
    let learning = snapshot(&mut tx, user, project, false).await?;
    let turn = sqlx::query_as(
        "WITH latest AS (
            SELECT t.id AS thread, t.selected_text, r.*
            FROM swartz.threads root JOIN swartz.threads t ON t.root_thread_id=root.id
            CROSS JOIN LATERAL (
                SELECT id, user_message_id, started_at, finished_at FROM swartz.current_runs
                WHERE thread_id=t.id AND status='succeeded'
                ORDER BY finished_at DESC, id DESC LIMIT 1
            ) r
            WHERE root.owner_id=$1 AND root.project_id=$2
              AND root.deleted_at IS NULL AND t.deleted_at IS NULL
            ORDER BY r.finished_at DESC, r.id DESC LIMIT 1
         )
         SELECT r.thread, r.finished_at, q.native_message AS question,
                CASE WHEN q.is_first THEN coalesce(r.selected_text,b.quote) END AS quote,
                ARRAY(SELECT node_id FROM swartz.learning_links WHERE project_id=$2 AND run_id=r.id) AS topics,
                (SELECT next_question FROM swartz.learning_links
                 WHERE project_id=$2 AND run_id=r.id AND next_question IS NOT NULL
                   AND ($3::jsonb -> node_id::text ->> 'skipped')='false'
                   AND NOT EXISTS (SELECT 1 FROM swartz.plan_revisions WHERE project_id=$2 AND created_at>r.started_at)
                   AND NOT EXISTS (SELECT 1 FROM swartz.goal_revisions WHERE project_id=$2 AND created_at>r.started_at)
                 ORDER BY node_id LIMIT 1) AS suggestion
         FROM latest r JOIN swartz.current_messages q ON q.id=r.user_message_id
         LEFT JOIN swartz.textbook_quotes b ON b.thread_id=r.thread",
    )
    .bind(user).bind(project).bind(&learning.states).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    Ok((learning, turn))
}
