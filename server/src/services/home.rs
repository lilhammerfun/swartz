//! Choose one next learning step from approved project facts without running a model on Home.
use crate::{
    models::{
        Result,
        conversation::{preview_text, visible_markdown},
        learning::Learning,
        nonempty,
        project::Project,
    },
    storage::{conversations::display_text, learning, projects},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

/// Small project-specific view. No full plan, assistant output or tool arguments leave the server.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Resume {
    /// Short plain-text excerpt from the latest approved goal.
    goal: Option<String>,
    /// Whether a plan exists, even if every topic is skipped.
    has_plan: bool,
    /// Short overview from the current plan, used to reorient returning learners.
    overview: Option<String>,
    /// Number of non-skipped topics including chapter introductions.
    total: usize,
    /// Number explained by the tutor. Never a measure of mastery.
    explained: usize,
    /// First eligible study topic, giving priority to the learner's unfinished focus.
    next: Option<String>,
    /// Latest completed exchange in a live conversation.
    last: Option<Exchange>,
}

/// A return link and just enough context to recognize the discussion.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Exchange {
    /// Actual conversation, which may be a related thread.
    thread: Uuid,
    /// Completion time in UTC, independent of opening Home.
    finished_at: DateTime<Utc>,
    /// Public learner text with any quoted passage removed.
    question: String,
    /// Optional practice prompt from the same successful turn.
    suggestion: Option<String>,
}

/// Rank only current, non-skipped topics. Stable plan order breaks ties.
fn next_step(context: &Learning, recent: &[Uuid]) -> (usize, usize, Option<String>) {
    let mut total = 0;
    let mut explained = 0;
    let mut candidate = None;
    for node in context.plan.iter().flat_map(|p| &p.nodes) {
        let Some(id) = node.id else { continue };
        let state = &context.states[id.to_string()];
        if state["skipped"] == true {
            continue;
        }
        total += 1;
        let linked = recent.contains(&id);
        if state["progress"] == "explained" {
            explained += 1;
            continue;
        }
        let rank = if context.focus == Some(id) {
            0
        } else if linked && state["progress"] == "explaining" {
            1
        } else if state["progress"] == "explaining" {
            2
        } else {
            3
        };
        if candidate.is_none_or(|(best, _)| rank < best) {
            candidate = Some((rank, &node.title));
        }
    }
    (total, explained, candidate.map(|(_, title)| title.clone()))
}

/// Only successful learning tool results can supply an exercise. The plan remains usable
/// with older models that never produced suggestions or when no conversation exists.
pub(crate) async fn resume(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Resume> {
    let (context, turn) = learning::resume(pool, user, project).await?;
    let (total, explained, next) =
        next_step(&context, turn.as_ref().map_or(&[], |t| t.topics.as_slice()));
    let last = if let Some(turn) = turn {
        let text = display_text(turn.question, turn.quote.as_deref())?;
        Some(Exchange {
            thread: turn.thread,
            finished_at: turn.finished_at,
            question: preview_text(&text, 72),
            suggestion: turn.suggestion,
        })
    } else {
        None
    };
    Ok(Resume {
        goal: context
            .goal
            .map(|g| preview_text(&visible_markdown(&g.markdown), 80)),
        has_plan: context.plan.is_some(),
        overview: context
            .plan
            .map(|plan| preview_text(&visible_markdown(&plan.overview), 80))
            .filter(|text| !text.is_empty()),
        total,
        explained,
        next,
        last,
    })
}

/// Recheck after locking because another tab may already have opened this workspace.
/// Initialization only creates a project. A chat still requires an explicit send.
pub(crate) async fn ensure_project(pool: &PgPool, user: Uuid, title: &str) -> Result<Vec<Project>> {
    nonempty(title)?;
    let mut tx = pool.begin().await?;
    projects::lock_owner(&mut tx, user).await?;
    let mut items = projects::list(&mut *tx, user).await?;
    if items.is_empty() {
        items.push(projects::insert(&mut *tx, user, title.trim(), "", true, false).await?);
    }
    tx.commit().await?;
    Ok(items)
}

/// Refine only the initial placeholder. Provider latency must not hold a database transaction.
pub(crate) async fn name_project(
    state: &crate::AppState,
    user: Uuid,
    project: Uuid,
    run: Uuid,
) -> Result<()> {
    let Some((question, connection, model)) =
        projects::naming_input(&state.pool, user, project, run).await?
    else {
        return Ok(());
    };
    let connection = super::connections::load(state, user, connection).await?;
    let meter = crate::storage::usage::Meter::new(
        &state.pool,
        user,
        Some(project),
        run,
        "title",
        &connection.provider_id,
        &model,
    );
    let title = crate::clients::llm::project_title(
        connection,
        &model,
        state.model_transport.clone(),
        meter,
        &preview_text(&question, 512),
    )
    .await?;
    projects::name_if_unchanged(&state.pool, user, project, run, &title).await
}
