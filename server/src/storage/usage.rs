//! Store provider-reported counters separately from chat and manuscript transactions.
//! A missing footer remains unknown, including when a later turn fails.
use crate::models::{
    Error, Result,
    drafting::{Distribution, Workload},
};
use chrono::{DateTime, Utc};
use rig::{
    agent::{AgentHook, DispatchAction, DispatchEvent, HookContext, OutcomeAction, OutcomeEvent},
    completion::Usage,
    effect::{EffectId, EffectKind},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Compare complete commissions, not individual model calls. The window is
/// anchored at manuscript completion so a slow start or later review cannot
/// split a task's costs. Include retries and reject the entire sample when a
/// provider counter is missing. Only disclose groups spanning five accounts.
pub(crate) async fn draft_distribution(
    db: &mut PgConnection,
    workload: &Workload,
    provider: &str,
    model: &str,
) -> Result<Option<Distribution>> {
    // Compute the curve and its median in one ordered aggregate. Only return
    // rounded interior percentiles, without account identifiers or raw extrema.
    Ok(sqlx::query_as(
        "WITH samples AS (
            SELECT u.owner_id, j.id, sum(u.total_tokens) AS tokens
            FROM swartz.textbook_jobs j
            JOIN swartz.textbooks b ON b.id=j.book_id
            JOIN swartz.projects p ON p.id=b.project_id
            JOIN swartz.model_usage u ON u.owner_id=p.owner_id AND u.task_id=j.id
            WHERE j.draft_kind=$1 AND j.draft_sections=$2 AND j.draft_research=$3
              AND j.draft_finished_at >= now() - interval '30 days' AND p.deleted_at IS NULL
            GROUP BY u.owner_id,j.id
            HAVING bool_and(u.provider=$4 AND u.model=$5 AND u.input_tokens IS NOT NULL
                AND u.output_tokens IS NOT NULL AND u.total_tokens IS NOT NULL)
              AND sum(u.total_tokens)>0
         ), summary AS (
            SELECT count(*) AS count,
                   percentile_cont(ARRAY(SELECT p::float8 / 100 FROM generate_series(5,95,5) p ORDER BY p))
                       WITHIN GROUP (ORDER BY tokens) AS levels
            FROM samples HAVING count(DISTINCT owner_id)>=5
         )
         SELECT count, ARRAY(
            SELECT round(value::numeric,1-floor(log(value::numeric))::int)::bigint
            FROM unnest(levels) WITH ORDINALITY AS q(value, position) ORDER BY position
         ) AS percentiles FROM summary",
    )
    .bind(&workload.kind)
    .bind(workload.sections)
    .bind(workload.research)
    .bind(provider)
    .bind(model)
    .fetch_optional(db)
    .await?)
}

/// Account budgets count model requests including the initial response.
#[derive(sqlx::FromRow, Deserialize, Serialize)]
pub(crate) struct Limits {
    /// Positive call limit for a new tool-enabled learner turn.
    pub chat: i32,
    /// Positive call limit per editor pass, excluding source extraction.
    pub textbook: i32,
}

/// Read within the caller's admission transaction or on a short-lived connection.
pub(crate) async fn limits(db: &mut PgConnection, user: Uuid) -> Result<Limits> {
    Ok(sqlx::query_as(
        "SELECT chat_turns AS chat,textbook_turns AS textbook FROM swartz.users WHERE id=$1",
    )
    .bind(user)
    .fetch_one(db)
    .await?)
}

/// Save both limits together without changing already admitted turns.
pub(crate) async fn save(pool: &PgPool, user: Uuid, limits: Limits) -> Result<()> {
    if limits.chat < 1 || limits.textbook < 1 {
        return Err(Error::Invalid("invalid_turn_limit"));
    }
    sqlx::query("UPDATE swartz.users SET chat_turns=$2,textbook_turns=$3 WHERE id=$1")
        .bind(user)
        .bind(limits.chat)
        .bind(limits.textbook)
        .execute(pool)
        .await?;
    Ok(())
}

/// Per-operation attribution shared by the real model attempts in a Rig runner.
#[derive(Clone)]
pub(crate) struct Meter {
    /// Writes use independent short transactions after each provider attempt.
    pool: PgPool,
    /// Authenticated owner of the model connection.
    user: Uuid,
    /// Project at call time, absent for connection tests.
    project: Option<Uuid>,
    /// Run or job ID, or a fresh ID for standalone calls.
    task: Uuid,
    /// Stable operation label, independent of the UI language.
    purpose: &'static str,
    /// Protocol selected by the saved connection, never its credentials.
    provider: String,
    /// Requested provider model identifier.
    model: String,
    /// Independent draft workers may disappear before a completion outcome.
    /// Other callers retain the ordinary single write after a response.
    record_dispatch: bool,
}

/// One serial model call within this Rig run. The run-local scratchpad carries
/// only the row identity, so a process loss leaves unknown counters in the ledger.
#[derive(Clone)]
struct Dispatched {
    /// Rig's effect identity distinguishes the completion from tool dispatches.
    effect: EffectId,
    /// Generated primary key of the attempt, owned by the current meter.
    row: i64,
}

impl Meter {
    /// Bind a task without retaining its prompt, output or connection secrets.
    pub(crate) fn new(
        pool: &PgPool,
        user: Uuid,
        project: Option<Uuid>,
        task: Uuid,
        purpose: &'static str,
        provider: &str,
        model: &str,
    ) -> Self {
        Self {
            pool: pool.clone(),
            user,
            project,
            task,
            purpose,
            provider: provider.into(),
            model: model.into(),
            record_dispatch: false,
        }
    }

    /// Count the start of a request even if the process never sees its outcome.
    /// A dispatch records an attempt, not a provider acknowledgement or invoice.
    pub(crate) fn track_dispatch(mut self) -> Self {
        self.record_dispatch = true;
        self
    }

    /// A child or reader shares the parent task but performs independent calls.
    pub(crate) fn for_phase(&self, purpose: &'static str) -> Self {
        Self {
            purpose,
            ..self.clone()
        }
    }

    /// The conversation driver dispatches directly, outside the agent hooks.
    pub(crate) async fn record(&self, usage: Option<Usage>, outcome: &'static str) {
        self.finish(None, usage.unwrap_or_default(), outcome).await;
    }

    /// Count observed outcomes once, independently of provisional ledger rows.
    async fn finish(&self, row: Option<i64>, u: Usage, outcome: &'static str) {
        // Only include canonical vendors and internal task names. A gateway model
        // name is free-form and cannot be used as a metric label.
        let vendor = crate::clients::llm::vendor(&self.provider);
        metrics::counter!("swartz_model_calls_total","provider"=>vendor,"purpose"=>self.purpose,
            "outcome"=>outcome)
        .increment(1);
        for (direction, tokens) in [("input", u.input_tokens), ("output", u.output_tokens)] {
            if let Some(tokens) = tokens {
                metrics::counter!("swartz_model_tokens_total","provider"=>vendor,
                    "purpose"=>self.purpose,"direction"=>direction)
                .increment(tokens);
            }
        }
        self.save(row, u).await;
    }

    /// Fill in the original row if dispatch was recorded. Keep unknown fields
    /// null and allow model execution to continue even if accounting fails.
    async fn save(&self, row: Option<i64>, u: Usage) -> Option<i64> {
        let query = match row {
            Some(id) => sqlx::query_scalar("UPDATE swartz.model_usage SET
                input_tokens=$2,output_tokens=$3,total_tokens=$4,cached_tokens=$5,reasoning_tokens=$6
                WHERE id=$1 RETURNING id").bind(id),
            None => sqlx::query_scalar("INSERT INTO swartz.model_usage
                (owner_id,project_id,task_id,purpose,provider,model,input_tokens,output_tokens,total_tokens,cached_tokens,reasoning_tokens)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id")
                .bind(self.user).bind(self.project).bind(self.task).bind(self.purpose).bind(&self.provider).bind(&self.model),
        };
        query
            .bind(u.input_tokens.and_then(|v| i64::try_from(v).ok()))
            .bind(u.output_tokens.and_then(|v| i64::try_from(v).ok()))
            .bind(u.total_tokens.and_then(|v| i64::try_from(v).ok()))
            .bind(u.cached_input_tokens.and_then(|v| i64::try_from(v).ok()))
            .bind(u.reasoning_tokens.and_then(|v| i64::try_from(v).ok()))
            .fetch_one(&self.pool).await
            .inspect_err(|error| tracing::warn!(task=%self.task,purpose=self.purpose,%error,"Token usage was not saved"))
            .ok()
    }
}

impl AgentHook for Meter {
    /// Rig dispatches one completion at a time per run. A later tool invocation
    /// must never consume or replace its parent completion's usage record.
    async fn on_dispatch(&self, ctx: &HookContext, event: DispatchEvent<'_>) -> DispatchAction {
        if self.record_dispatch
            && matches!(event.kind, EffectKind::Completion { .. })
            && let Some(row) = self.save(None, Usage::default()).await
        {
            ctx.scratchpad().insert(Dispatched {
                effect: event.id,
                row,
            });
        }
        DispatchAction::Proceed
    }

    /// Record provider usage even for a rejected structured response. A tool
    /// result itself consumes no additional model tokens.
    async fn on_outcome(&self, ctx: &HookContext, event: OutcomeEvent<'_>) -> OutcomeAction {
        if matches!(event.kind, EffectKind::Completion { .. }) {
            let outcome = match event.outcome {
                Ok(_) => "success",
                Err(error) if error.http_status == Some(429) => "provider_rate_limit",
                Err(_) => "provider_error",
            };
            let row = ctx
                .scratchpad()
                .remove::<Dispatched>()
                .filter(|p| p.effect == event.id)
                .map(|p| p.row);
            let usage = event
                .completion()
                .map(|response| response.usage)
                .unwrap_or_default();
            self.finish(row, usage, outcome).await;
        }
        OutcomeAction::proceed()
    }
}

/// Fold all chat phases, including delegated answers and steered turns. Project
/// naming uses the same run ID but is a separate task in the usage report.
pub(crate) async fn chat_total(pool: &PgPool, user: Uuid, run: Uuid) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar("SELECT jsonb_strip_nulls(jsonb_build_object(
        'input',sum(input_tokens),'output',sum(output_tokens),'total',sum(total_tokens),
        'partial',CASE WHEN bool_or(input_tokens IS NULL OR output_tokens IS NULL OR total_tokens IS NULL) THEN true END))
        FROM swartz.model_usage WHERE owner_id=$1 AND task_id=$2 AND purpose IN ('chat','subagent')
        HAVING count(*)>0").bind(user).bind(run).fetch_optional(pool).await?)
}

/// Aggregate only the signed-in owner's calls in the half-open time range.
/// Cache reads and reasoning are subsets of input and output respectively.
pub(crate) async fn report(
    pool: &PgPool,
    user: Uuid,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
) -> Result<Vec<Value>> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object(
        'task',u.task_id,'project',u.project_id,'title',p.title,
        'purpose',u.purpose,'provider',u.provider,'model',u.model,
        'time',max(u.recorded_at),'calls',count(*),
        'partial',count(*) FILTER (WHERE input_tokens IS NULL OR output_tokens IS NULL OR total_tokens IS NULL),
        'input',sum(input_tokens),'output',sum(output_tokens),'total',sum(total_tokens),
        'cached',sum(cached_tokens),'reasoning',sum(reasoning_tokens))
        FROM swartz.model_usage u LEFT JOIN swartz.projects p ON p.id=u.project_id AND p.owner_id=u.owner_id
        WHERE u.owner_id=$1 AND u.recorded_at >= $2 AND u.recorded_at < $3
        GROUP BY u.task_id,u.project_id,p.title,u.purpose,u.provider,u.model
        ORDER BY max(u.recorded_at) DESC")
        .bind(user).bind(start).bind(end).fetch_all(pool).await?)
}
