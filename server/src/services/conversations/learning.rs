//! Rig tools prepare typed host actions. The driver commits them with the SDK
//! state, releasing all model resources while an interaction awaits its owner.
use crate::{
    models::{
        Error, Result as BusinessResult,
        approval::{Decision as Approval, Review, Subject},
        conversation::{Checkpoint, RunKey},
        drafting::{Author, Distribution, Workload},
        learning::{
            Coverage, Decision, Draft, Impact, InstructionalDesign, Learning, LearningEvidence,
            Plan, Release, Reply, TeachingOutline,
        },
        nonempty,
        textbook::RevisionRequest,
    },
    storage::{goals, learning, study, textbooks::drafts},
};
use chrono::{DateTime, Utc};
use rig::tool::{ContextValue, Tool, ToolContext, ToolExecutionError};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use std::sync::Arc;
use uuid::Uuid;

/// A run's authorized project and the exact versions disclosed to its model.
pub(super) struct AskUser {
    /// Whether this view addresses a published textbook in the current project.
    pub can_revise: bool,
    /// Used only to resolve an explicit restoration from immutable revisions.
    pub pool: PgPool,
    /// Owner resolved by session authentication.
    pub user: Uuid,
    /// Project at dispatch, rechecked at save.
    pub project: Uuid,
    /// Original learning context plus this run's committed decisions.
    pub context: Arc<Learning>,
    /// Current chat connection and model, only when whole-book writing is enabled.
    pub writer: Option<(Uuid, String)>,
}

/// Offer writing for explicit requests or when a proposed course change
/// affects a published book. Omit for a save without a writing recommendation.
/// Use an empty object to fill gaps while keeping existing lessons.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct WritingRequest {
    /// Fill gaps and revise only lessons affected by the change of course.
    #[serde(default)]
    adapt: bool,
    /// Teach every section afresh when requested or the entire course needs it.
    /// Do not combine with adapt.
    #[serde(default)]
    rewrite: bool,
    /// Only on explicit request to draft the opening of an unpublished book for review.
    #[serde(default, rename = "openingOnly")]
    opening_only: bool,
    /// Only for an explicit request to try the complete first chapter, including subheadings.
    #[serde(default, rename = "firstChapterOnly")]
    first_chapter_only: bool,
    /// Request public web research for this book only when explicitly requested.
    #[serde(default)]
    research: bool,
}

/// The exact cost and publication choices shown to the learner before starting.
#[derive(Serialize, Deserialize)]
struct Writing {
    /// Account model and optional web grant, with no secrets.
    author: Author,
    /// Whether the resulting manuscript needs review before publication.
    review: bool,
    /// Approved or proposed outline size including chapter introductions.
    sections: usize,
    /// Omitted for older approvals and when usage statistics are unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    comparison: Option<Comparison>,
}

/// Historical token use shown alongside the exact work being commissioned.
#[derive(Serialize, Deserialize)]
struct Comparison {
    /// Work determined by the approved plan and reusable prose, not the model.
    workload: Workload,
    /// Absent when there are too few comparable tasks to disclose a group.
    distribution: Option<Distribution>,
}

/// The exact server-resolved preview. This is host metadata, not the
/// model's tool answer. An ordinary question has no draft.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Question {
    /// The learner sees this question before responding.
    question: String,
    /// Suggestions have no authority to modify project data.
    options: Vec<String>,
    /// Original owner-scoped project, fixed before showing the request.
    project_id: Uuid,
    /// Complete changes with resolved identities and version preconditions.
    draft: Option<Draft>,
    /// Optional writing offer. The learner can approve course changes without it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    writing: Option<Writing>,
    /// Historical goal shown when restoring an earlier revision.
    restore_goal: Option<i64>,
    /// Historical plan shown when restoring an earlier revision.
    restore_plan: Option<i64>,
    /// Original timestamp resolved with the goal, without a client history lookup.
    restore_goal_at: Option<DateTime<Utc>>,
    /// Original timestamp of the exact plan selected for restoration.
    restore_plan_at: Option<DateTime<Utc>>,
    /// Names used to show moves and renames against the model's original tree.
    previous_titles: std::collections::HashMap<Uuid, String>,
}

impl ContextValue for Question {
    const KEY: &'static str = "swartz.question";
}

/// Ordinary questions can offer suggestions. Only a separate draft gets approval controls.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Ask {
    /// Human-readable question including the reason for proposed changes.
    question: String,
    /// Suggested responses are always feedback and never approval.
    #[serde(default)]
    options: Vec<String>,
    /// Omitted for feedback. The server supplies the actions for an approval request.
    draft: Option<Proposal>,
}

/// Everything the model requests to save together in a single explicit approval.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Proposal {
    /// One review covers all targeted corrections to the same edition.
    revisions: Option<Vec<RevisionRequest>>,
    /// May be the only action when a learning plan already exists.
    write_textbook: Option<WritingRequest>,
    /// A proposed first title when commissioning, or a rename of the published edition.
    book_title: Option<String>,
    /// Proposed goal, omitted for a plan-only change.
    goal: Option<String>,
    /// Proposed full outline, including unchanged nodes.
    plan: Option<Plan>,
    /// Read the exact saved Markdown instead of asking the model to copy it.
    restore_goal: Option<i64>,
    /// Read the exact saved tree with its original stable identities.
    restore_plan: Option<i64>,
}

impl AskUser {
    /// Resolve the editor from project preferences or this turn. No model-generated
    /// account identifier can be used to select a billing or research connection.
    async fn writing(
        &self,
        request: &WritingRequest,
        plan: &Plan,
        plan_version: i64,
        goal_version: Option<i64>,
    ) -> BusinessResult<Writing> {
        use crate::storage::{connections, textbooks};
        let (connection, model) = self
            .writer
            .as_ref()
            .ok_or(Error::Invalid("drafts_unavailable"))?;
        let mut db = self.pool.acquire().await?;
        let prefs = textbooks::settings(&mut db, self.project).await?;
        let connection_id = prefs.author_connection.unwrap_or(*connection);
        let credential = connections::credential(&mut *db, self.user, connection_id).await?;
        let web_connection = if request.research {
            Some(
                crate::services::web::resolve(&mut *db, self.user, &credential, connection_id)
                    .await?
                    .ok_or(Error::Invalid("web_unavailable"))?,
            )
        } else {
            None
        };
        let author = Author {
            connection_id,
            model_id: prefs.author_model.unwrap_or_else(|| model.clone()),
            web_connection,
            adapt: request.adapt,
            rewrite: request.rewrite,
            opening_only: request.opening_only,
            first_chapter_only: request.first_chapter_only,
        };
        let workload = drafts::preview(
            &mut db,
            self.project,
            plan,
            plan_version,
            goal_version,
            author.clone(),
        )
        .await?;
        let comparison = crate::storage::usage::draft_distribution(
            &mut db,
            &workload,
            &credential.provider_id,
            &author.model_id,
        )
        .await
        .inspect_err(|error| tracing::warn!(%error, "Draft usage comparison unavailable"))
        .ok()
        .map(|distribution| Comparison {
            workload,
            distribution,
        });
        Ok(Writing {
            review: author.requires_review(prefs.review_textbook, self.context.edition.is_some()),
            author,
            sections: plan.nodes.len(),
            comparison,
        })
    }

    /// Resolve immutable history on the server and bind the preview to the model's input versions.
    async fn draft(&self, args: &mut Proposal, question: &mut Question) -> BusinessResult<Draft> {
        if let Some(requests) = &args.revisions {
            if !self.can_revise
                || requests.is_empty()
                || args.goal.is_some()
                || args.plan.is_some()
                || args.restore_goal.is_some()
                || args.restore_plan.is_some()
                || args.book_title.is_some()
                || args.write_textbook.is_some()
            {
                return Err(Error::Invalid("invalid_book_edit"));
            }
            for request in requests {
                nonempty(&request.target)?;
                nonempty(&request.change)?;
            }
        }
        if args.goal.is_some() && args.restore_goal.is_some()
            || args.plan.is_some() && args.restore_plan.is_some()
        {
            return Err(Error::Invalid("choose_draft_or_restoration"));
        }
        let goal = if let Some(v) = args.restore_goal {
            let goal = goals::revision(&self.pool, self.user, self.project, v).await?;
            question.restore_goal_at = Some(goal.created_at);
            Some(goal.markdown)
        } else {
            args.goal.take()
        };
        if let Some(text) = &goal {
            nonempty(text)?;
        }
        let mut plan = if let Some(v) = args.restore_plan {
            let (plan, created) =
                learning::revision(&self.pool, self.user, self.project, v).await?;
            question.restore_plan_at = Some(created);
            Some(plan)
        } else {
            args.plan.take()
        };
        if goal.is_none()
            && plan.is_none()
            && args.book_title.is_none()
            && args.write_textbook.is_none()
            && args.revisions.is_none()
        {
            return Err(Error::Invalid("supply_goal_plan_or_restore_version"));
        }
        let context = &self.context;
        let book_title = args
            .book_title
            .take()
            .map(|s| s.trim().to_owned())
            .filter(|s| Some(s) != context.book_title.as_ref());
        if let Some(title) = &book_title {
            nonempty(title)?;
            if context.book_title.is_none() && args.write_textbook.is_none() {
                return Err(Error::Invalid("no_textbook"));
            }
        }
        if args.restore_plan.is_none()
            && let Some(p) = &mut plan
        {
            p.prepare(context.plan.as_ref())?;
        }
        let goal_changed = goal
            .as_deref()
            .is_some_and(|text| context.goal.as_ref().is_none_or(|g| g.markdown != text));
        let plan_changed = plan
            .as_ref()
            .is_some_and(|p| context.plan.as_ref() != Some(p));
        let goal_version = context.goal.as_ref().map(|g| g.version);
        if let Some(request) = &args.write_textbook {
            let outline = plan
                .as_ref()
                .or(context.plan.as_ref())
                .ok_or(Error::Invalid("plan_required"))?;
            // Use the proposed revisions so a changed course realigns any
            // stopped manuscript before the preview counts missing headings.
            let target_plan = context.plan_version.unwrap_or_default() + i64::from(plan_changed);
            let target_goal = if goal_changed {
                Some(goal_version.unwrap_or_default() + 1)
            } else {
                goal_version
            };
            question.writing = Some(
                self.writing(request, outline, target_plan, target_goal)
                    .await?,
            );
        }
        let release = if let Some(from) = &context.edition
            && (goal_changed || plan_changed || book_title.is_some())
        {
            let impact = Impact::of(goal_changed, plan_changed);
            Some(Release {
                from: from.clone(),
                to: impact.next(from)?,
                impact,
            })
        } else {
            None
        };
        Ok(Draft {
            revisions: args.revisions.take().unwrap_or_default(),
            previous_book_title: book_title.as_ref().and(context.book_title.clone()),
            book_title,
            release,
            goal_version,
            plan_version: context.plan_version,
            goal,
            plan,
        })
    }
}

impl Tool for AskUser {
    const NAME: &'static str = "ask_user";
    type Args = Ask;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Separate model suggestions from the user's authoritative decision.
    fn description(&self) -> String {
        "Ask for feedback with question and optional options, or request a save with question and draft. Options only collect feedback. Propose a warranted correction with the complete draft or restoration version. Include goal and plan together when both need revision. Explain how course changes affect published lessons. Include bookTitle for textbook title changes. The app provides approval controls. Only status=saved confirms a save.".into()
    }

    /// Flat preorder supports any tree depth without provider-specific recursive schema references.
    fn parameters(&self) -> Value {
        // Embedded schemas share the tool root and cannot reference separate $defs.
        let mut settings = schemars::generate::SchemaSettings::default();
        settings.inline_subschemas = true;
        let mut generator = settings.into_generator();
        let plan = json!({"type":"object","required":["overview","nodes"],"additionalProperties":false,
            "description":"The complete learning path. Use design at the level of a meaningful outcome, usually a chapter. Keep relevant existing designs when moving topics. Explain how this outcome contributes to the goal.",
            "properties":{
            "dialogue":TeachingOutline::json_schema(&mut generator),
            "overview":{"type":"string","description":"The overall ability and why this path fits the reader's starting point."},"nodes":{"type":"array","description":"One flat preorder array. Use depth for nesting. Never use a children field.","minItems":1,"items":{
                "type":"object","additionalProperties":false,"required":["depth","title","markdown"],"properties":{
                    "id":{"type":"string","description":"Copy existing ID for moves, edits or renames. Omit for new or replacement subjects."},
                    "depth":{"type":"integer","minimum":0,"description":"Preorder. Roots are 0, children one deeper."},
                    "title":{"type":"string","description":"An enduring textbook heading without numbering or editorial history."},
                    "markdown":{"type":"string","description":"What the reader will learn, why it belongs here and how it helps with the next step."},
                    "design":InstructionalDesign::json_schema(&mut Default::default())
                }
            }}
        }});
        let mut schema = json!({"type":"object","additionalProperties":false,"required":["question"],"properties":{
            "question":{"type":"string","description":"Ask a question or explain the proposed changes and their impact."},
            "options":{"type":"array","items":{"type":"string"},"description":"Feedback only. Omit for approval. Never use options to confirm a save."},
            "draft":{"type":"object","additionalProperties":false,
                "description":"Required for approval. Include only the documents to change. For a goal-only edit supply draft.goal and omit plan.",
                "properties":{
                    "goal":{"type":"string","description":"Complete reader-facing Markdown. State the desired ability, context and scope in the learner's language."},
                    "plan":plan,
                    "bookTitle":{"type":"string","description":"New title of an existing textbook. Supply alone for a rename or alongside a scope change."},
                    "restoreGoal":{"type":"integer","description":"Exact goal version to restore instead of providing goal."},
                    "restorePlan":{"type":"integer","description":"Exact plan version to restore instead of providing plan."}
                }
            }
        }});
        if self.can_revise {
            schema["properties"]["draft"]["properties"]["revisions"] = json!({
                "type":"array","minItems":1,
                "description":"Standalone approval for specific prose changes. In question explain why the changes are needed.",
                "items": RevisionRequest::json_schema(&mut generator)
            });
        }
        if self.writer.is_some() {
            let properties = &mut schema["properties"]["draft"]["properties"];
            properties["writeTextbook"] =
                json!(WritingRequest::json_schema(&mut Default::default()));
            properties["bookTitle"]["description"] = json!(
                "For a first book, include the learner's requested title with writeTextbook. For a published book, supply only for a rename."
            );
        }
        schema
    }

    /// Publish the frozen request to the driver, leaving the Rig call unanswered.
    async fn call(&self, ctx: &mut ToolContext, mut args: Ask) -> Result<Value, Self::Error> {
        nonempty(&args.question).map_err(|e| ToolExecutionError::invalid_args(e.to_string()))?;
        let mut question = Question {
            question: args.question,
            options: args.options,
            project_id: self.project,
            draft: None,
            writing: None,
            restore_goal: args.draft.as_ref().and_then(|d| d.restore_goal),
            restore_plan: args.draft.as_ref().and_then(|d| d.restore_plan),
            restore_goal_at: None,
            restore_plan_at: None,
            previous_titles: Default::default(),
        };
        if let Some(proposal) = &mut args.draft {
            if !question.options.is_empty() {
                return Err(ToolExecutionError::invalid_args(
                    "Omit options when submitting a draft. The app provides approval controls.",
                ));
            }
            let draft = self
                .draft(proposal, &mut question)
                .await
                .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))?;
            if draft.plan.is_some() {
                question.previous_titles = self
                    .context
                    .plan
                    .iter()
                    .flat_map(|p| &p.nodes)
                    .filter_map(|node| node.id.map(|id| (id, node.title.clone())))
                    .collect();
            }
            question.draft = Some(draft);
        }
        ctx.insert_result(question)
            .map_err(|e| ToolExecutionError::other(e.to_string()))?;
        Ok(Value::Null)
    }
}

/// Resolve the exact pending Rig slot under the owning thread and run locks.
/// A racing response or deletion cannot reuse the same preview. No
/// browser data can replace the approved document or the model call ID.
pub(crate) async fn answer(
    state: &crate::AppState,
    key: RunKey,
    id: Uuid,
    reply: Reply,
) -> BusinessResult<()> {
    use crate::storage::conversations as store;
    use rig::{
        conversation::{Aside, Author},
        run::{AgentRunStep, PendingToolCall},
        tool::{ToolOutput, ToolResult},
    };
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, key.user, key.thread, true, false).await?;
    let saved = store::execution(&mut tx, key, true).await?;
    let preview = &saved.questions[id.to_string()];
    if saved.status != "running" || saved.in_flight || preview.is_null() {
        return Err(Error::Conflict("question_closed"));
    }
    let mut question: Question =
        serde_json::from_value(preview.clone()).map_err(anyhow::Error::from)?;
    let mut checkpoint = saved.restore()?;
    let mut output = saved.output()?;
    let previous = checkpoint.agent.messages().len();
    let AgentRunStep::CallTools { calls } =
        checkpoint.agent.next_step().map_err(anyhow::Error::from)?
    else {
        return Err(Error::Conflict("question_closed"));
    };
    let Some(PendingToolCall::Execute(call)) = calls.into_iter().next() else {
        return Err(Error::Conflict("question_closed"));
    };
    if call.name().as_str() != AskUser::NAME {
        return Err(Error::Conflict("question_closed"));
    }
    // A course decision by itself supplies no lesson for the automatic editor.
    // A genuine teaching turn can still record coverage independently.
    checkpoint.metadata_review |= question.draft.is_some();
    let kind = if question.draft.is_some() && matches!(reply.decision, Decision::Review(_)) {
        "swartz.decision"
    } else {
        "swartz.reply"
    };
    let project = question.project_id;
    let writing = question.writing.take();
    let approved = reply.decision == Decision::Review(Approval::Approve);
    if let Some(author) = &reply.write_draft {
        if !approved {
            return Err(Error::Invalid("invalid_decision"));
        }
        if let Some(preview) = &writing {
            if *author != preview.author {
                return Err(Error::Conflict("book_changed"));
            }
        } else {
            // A first plan can carry a client-selected author. A published
            // course needs the exact scope and price preview shown in chat.
            if checkpoint
                .learning
                .as_ref()
                .is_some_and(|c| c.edition.is_some())
            {
                return Err(Error::Conflict("book_changed"));
            }
            if question.draft.as_ref().is_none_or(|d| d.plan.is_none()) {
                return Err(Error::Invalid("plan_required"));
            }
        }
    } else if approved
        && writing.is_some()
        && !question
            .draft
            .as_ref()
            .is_some_and(|d| d.plan.is_some() || d.goal.is_some())
    {
        // Standalone writing has no learning document to approve separately.
        return Err(Error::Invalid("plan_required"));
    }
    // A first title belongs to the commissioned manuscript. It cannot
    // rename an edition or become a saved change if only the plan is accepted.
    let initial_title = question
        .draft
        .as_mut()
        .filter(|d| writing.is_some() && d.previous_book_title.is_none())
        .and_then(|d| d.book_title.take());
    let mut result = respond(&mut tx, key, id, &mut checkpoint, question, &reply).await?;
    if let Some(author) = reply.write_draft {
        // The learning decision still holds the project lock. A failed admission
        // rolls back the decision so the learner can choose to save only.
        let context = checkpoint
            .learning
            .as_ref()
            .ok_or(Error::Conflict("question_closed"))?;
        // The owner's learning approval has locked this project. Recheck the
        // displayed edition and publication policy before reserving paid work.
        if let Some(preview) = &writing {
            use crate::storage::textbooks;
            let edition = textbooks::edition(&mut tx, project).await?;
            let prefs = textbooks::settings(&mut tx, project).await?;
            if edition != context.edition
                || author.requires_review(prefs.review_textbook, edition.is_some())
                    != preview.review
            {
                return Err(Error::Conflict("book_changed"));
            }
        }
        let scope = drafts::Scope {
            initial_title,
            // A confirmed task can start before this turn finishes. Resolve both
            // pending profile changes here, without committing either one early.
            audience: Some(crate::models::drafting::Audience {
                personal: checkpoint
                    .personal_profile
                    .as_ref()
                    .unwrap_or(&context.personal_profile)
                    .clone(),
                project: checkpoint
                    .profile
                    .as_ref()
                    .unwrap_or(&context.audience)
                    .clone(),
            }),
            version: None,
            plan: context
                .plan_version
                .ok_or(Error::Invalid("plan_required"))?,
            goal: context.goal.as_ref().map(|g| g.version),
        };
        let job =
            crate::services::drafting::admit(state, &mut tx, key.user, project, author, scope)
                .await?;
        result["status"] = json!("saved");
        result["draftJobId"] = json!(job);
    }
    let aside = Aside::new(
        kind,
        Author::user(),
        json!({"runId":key.id,"questionId":id,"decision":reply.decision,"saved":result["saved"]}),
    );
    let queued = result["revisionQueued"] == true;
    let result = ToolResult::success(ToolOutput::json(result));
    // Wire IDs are not exposed in the display projection. Recover this
    // pending tool's ID from the authenticated machine, never the client.
    if let Some(tool) = output.activity.tools.last_mut() {
        tool.call = Some(call.id().clone());
    }
    output.activity.result(&call.tool_call().answer(&result));
    checkpoint
        .agent
        .answer(call.answer(result))
        .map_err(anyhow::Error::from)?;
    store::append_turn(
        &mut tx,
        &row,
        key.id,
        &checkpoint.agent.messages()[previous..],
        Some(aside),
    )
    .await?;
    output.revision += 1;
    if !store::checkpoint(&mut tx, key.id, &checkpoint, &output, false, &json!({})).await? {
        return Err(Error::Conflict("question_closed"));
    }
    let live = state.runs.get(key.id).await;
    tx.commit().await?;
    if queued {
        state.editor.notify_one();
    }
    if let Some(live) = live {
        live.resume.notify_one();
    } else {
        crate::workers::conversations::spawn(state.clone(), key).await;
    }
    Ok(())
}

/// Resolve one locked question. A choice is feedback even if it says "approve".
/// Only the shared decision operation can run the versioned business write.
pub(super) async fn respond(
    db: &mut PgConnection,
    key: RunKey,
    id: Uuid,
    checkpoint: &mut Checkpoint,
    question: Question,
    reply: &Reply,
) -> BusinessResult<Value> {
    let mut result = json!(reply);
    result["status"] = json!("not_saved");
    let project = question.project_id;
    if checkpoint.project != Some(project) {
        return Err(Error::Conflict("question_closed"));
    }
    let Decision::Review(decision) = reply.decision else {
        if question
            .draft
            .as_ref()
            .is_some_and(|d| !d.revisions.is_empty())
        {
            return Err(Error::Invalid("invalid_decision"));
        }
        nonempty(&reply.feedback)?;
        study::talk(db, key.thread).await?;
        result["message"] = json!(
            "Feedback only. No changes were saved. If the reply establishes a needed correction within this project, submit a complete draft via ask_user without options for explicit approval."
        );
        return Ok(result);
    };
    let Some(draft) = question.draft else {
        // The learner may skip a clarification without reviewing anything.
        return if decision == Approval::Defer {
            Ok(result)
        } else {
            Err(Error::Invalid("no_draft"))
        };
    };
    let review = Review {
        id,
        run: Some(key.id),
        user: key.user,
        subject: if draft.revisions.is_empty() {
            Subject::Learning
        } else {
            Subject::Textbook
        },
    };
    if !draft.revisions.is_empty() {
        // Commit the reviewed brief with the decision. A failed chat acknowledgment
        // cannot lose an approved edit, and retries cannot submit the same review twice.
        let queued = crate::services::approvals::decide(db, review, decision, async |db| {
            learning::lock(db, key.user, project).await?;
            let edition = crate::storage::textbooks::edition(db, project).await?;
            if edition.is_none()
                || edition.as_ref()
                    != checkpoint
                        .learning
                        .as_ref()
                        .and_then(|c| c.edition.as_ref())
                || !crate::storage::textbooks::jobs::enqueue_turn(
                    db,
                    project,
                    key.id,
                    &draft.revisions,
                )
                .await?
            {
                return Err(Error::Conflict("book_changed"));
            }
            Ok(())
        })
        .await?;
        if queued.is_some() {
            result["status"] = json!("saved");
            result["revisionQueued"] = json!(true);
        }
        return Ok(result);
    }
    if decision == Approval::Approve
        && draft.goal.is_some()
        && (draft.goal_version.is_some()
            || draft
                .release
                .as_ref()
                .is_some_and(|r| r.impact == Impact::Major))
        && !reply.confirm_goal
    {
        return Err(Error::Invalid("confirm_goal_change"));
    }
    let saved = crate::services::approvals::decide(db, review, decision, async |db| {
        learning::approve(db, key.user, project, key.thread, &draft).await
    })
    .await?;
    let Some((goal, version)) = saved else {
        return Ok(result);
    };
    if goal.is_none() && version.is_none() && draft.book_title.is_none() {
        result["status"] = json!("unchanged");
        return Ok(result);
    }
    let context = checkpoint
        .learning
        .as_mut()
        .ok_or(Error::Conflict("question_closed"))?;
    if let Some(plan) = draft.plan
        && version.is_some()
    {
        result["nodes"] = json!(
            plan.nodes
                .iter()
                .map(|n| json!({"id":n.id,"title":n.title}))
                .collect::<Vec<_>>()
        );
        context.plan = Some(plan);
        context.plan_version = version;
    }
    if let Some(release) = draft.release {
        result["edition"] = json!(release.to);
        context.edition = Some(release.to);
    }
    result["status"] = json!("saved");
    result["saved"] = json!({"projectId":project,"goalVersion":goal.as_ref().map(|g|g.version),"planVersion":version});
    if let Some(title) = draft.book_title {
        result["saved"]["bookTitle"] = json!(title);
        context.book_title = Some(title);
    }
    if goal.is_some() {
        context.goal = goal;
    }
    Ok(result)
}

/// The agent can associate this answer with existing subjects, never choose a different message.
pub(super) struct RecordLearning {
    /// Valid subjects come from the disclosed or newly approved plan.
    pub context: Arc<Learning>,
}

/// An answer may cover several independent subjects.
#[derive(Serialize, Deserialize)]
pub(super) struct Record {
    /// Each entry links the current discussion and optionally advances explanation.
    pub items: Vec<Coverage>,
}

impl ContextValue for Record {
    const KEY: &'static str = "swartz.coverage";
}

impl Tool for RecordLearning {
    const NAME: &'static str = "record_learning";
    type Args = Record;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Progress describes teaching. A separate observation requires actual learner work.
    fn description(&self) -> String {
        "Link this answer to relevant current plan nodes. Record explaining or explained only for teaching in this answer. Omit progress for a related question. Include evidence only when the learner actually attempted the task in this turn. Describe the work briefly in their language, excluding personal details. Never infer mastery or count your own work. For the main topic suggest a short, self-contained nextQuestion to resolve the next difficulty or apply the idea elsewhere. Omit it if practice was declined. Changes commit with the final answer.".into()
    }

    /// Node IDs are scoped to this project's approved tree.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["items"],"properties":{"items":{"type":"array","items":{
            "type":"object","required":["id"],"additionalProperties":false,"properties":{
                "id":{"type":"string"},
                "progress":{"type":"string","enum":["explaining","explained"]},
                "evidence":LearningEvidence::json_schema(&mut Default::default()),
                "nextQuestion":{"type":"string","description":"One concrete follow-up question the learner can ask in a new chat."}
            }
        }}}})
    }

    /// Do not advance progress for a cancelled or failed answer.
    async fn call(&self, ctx: &mut ToolContext, args: Record) -> Result<Value, Self::Error> {
        let context = &self.context;
        if args.items.is_empty()
            || !context
                .plan
                .as_ref()
                .is_some_and(|plan| args.items.iter().all(|item| plan.contains(item.id)))
        {
            return Err(ToolExecutionError::invalid_args(
                "Use current plan node IDs.",
            ));
        }
        ctx.insert_result(args)
            .map_err(|e| ToolExecutionError::other(e.to_string()))?;
        Ok(json!({"status":"pending_answer"}))
    }
}

/// Stage learner facts independently of approval for curriculum edits.
pub(super) struct UpdateLearnerProfile;

/// A tool can select a scope, never an owner or project ID. Unscoped updates
/// from existing turns retain their original project-only meaning.
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum ProfileScope {
    Personal,
    #[default]
    Project,
}

/// One complete replacement for the selected learner profile.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Profile {
    /// Personal facts apply to other projects. Project facts never leave this project.
    #[serde(default)]
    pub scope: ProfileScope,
    /// Preserve relevant prior details. Empty clears the profile on an explicit request.
    pub profile: String,
}

impl ContextValue for Profile {
    const KEY: &'static str = "swartz.learner_profile";
}

impl Tool for UpdateLearnerProfile {
    const NAME: &'static str = "update_learner_profile";
    type Args = Profile;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Describe the automatic write separately from an approval request.
    fn description(&self) -> String {
        "Remember a clear, durable learner statement or correction. Use personal for transferable experience, reading level or lasting preferences and project for subject-specific background. Replace only the selected profile, preserving its other relevant facts. Do not copy project facts into personal memory. Exclude sensitive data, goals, inferred mastery and one-off or book-only instructions. A successful answer saves the update unless the profile changed concurrently.".into()
    }

    /// Keep project identity and the starting profile under server control.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["scope","profile"],"properties":{
            "scope":{"type":"string","enum":["personal","project"],"description":"personal replaces personalProfile across projects. project replaces only the current audience."},
            "profile":{"type":"string","description":"Complete updated short profile for this scope in the learner's language. Empty only if the learner asks to clear it."}
        }})
    }

    /// Stage the replacement in the same checkpoint as other learning observations.
    async fn call(&self, ctx: &mut ToolContext, args: Profile) -> Result<Value, Self::Error> {
        ctx.insert_result(args)
            .map_err(|e| ToolExecutionError::other(e.to_string()))?;
        Ok(json!({"status":"pending_answer"}))
    }
}
