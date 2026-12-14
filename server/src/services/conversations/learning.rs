//! Native Rig tools for a project turn. Web replies resume the same tool future via the live run.
use crate::{
    models::{
        Error, Result as BusinessResult,
        learning::{Coverage, Decision, Draft, Plan},
        nonempty,
    },
    storage::{
        goals,
        learning::{self, Learning},
    },
    workers::conversations::LiveRun,
};
use rig::tool::{Tool, ToolContext, ToolExecutionError};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::sync::{Mutex, oneshot};
use uuid::Uuid;

/// A run's authorized project and the exact versions disclosed to its model.
#[derive(Clone)]
pub(super) struct AskUser {
    /// Shared storage and the independent book worker's wake signal.
    pub state: crate::AppState,
    /// The approving exchange supplies the initial model and draft material.
    pub run: Uuid,
    /// Owner resolved by session authentication.
    pub user: Uuid,
    /// Root project at dispatch, rechecked at save.
    pub project: Uuid,
    /// Chat or branch in which the user will see the preview.
    pub thread: Uuid,
    /// Existing run snapshot channel and one-shot response senders.
    pub live: LiveRun,
    /// Initial learning context plus changes this turn has successfully saved.
    pub context: Arc<Mutex<Learning>>,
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
    /// Resolve immutable history on the server and bind the preview to the model's input versions.
    async fn draft(&self, args: &mut Proposal) -> BusinessResult<Draft> {
        if args.goal.is_some() && args.restore_goal.is_some()
            || args.plan.is_some() && args.restore_plan.is_some()
        {
            return Err(Error::Invalid("choose_draft_or_restoration"));
        }
        let goal = if let Some(v) = args.restore_goal {
            Some(
                goals::revision(&self.state.pool, self.user, self.project, v)
                    .await?
                    .markdown,
            )
        } else {
            args.goal.take()
        };
        if let Some(text) = &goal {
            nonempty(text)?;
        }
        let mut plan = if let Some(v) = args.restore_plan {
            Some(learning::revision(&self.state.pool, self.user, self.project, v).await?)
        } else {
            args.plan.take()
        };
        if goal.is_none() && plan.is_none() {
            return Err(Error::Invalid("supply_goal_plan_or_restore_version"));
        }
        let context = self.context.lock().await;
        if args.restore_plan.is_none()
            && let Some(p) = &mut plan
        {
            p.prepare(context.plan.as_ref())?;
        }
        Ok(Draft {
            goal_version: context.goal.as_ref().map(|g| g.version),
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
        "Ask for feedback with question and optional options, or request a save with question and draft. Options only collect feedback. For every Goal or Plan change supply the complete draft or restoration version. The app shows approval controls automatically. Only status=saved with new version numbers confirms a write.".into()
    }

    /// Flat preorder supports any tree depth without provider-specific recursive schema references.
    fn parameters(&self) -> Value {
        let plan = json!({"type":"object","required":["overview","nodes"],"additionalProperties":false,"properties":{
            "overview":{"type":"string"},"nodes":{"type":"array","description":"One flat preorder array. Use depth for nesting. Never use a children field.","minItems":1,"items":{
                "type":"object","additionalProperties":false,"required":["depth","title","markdown"],"properties":{
                    "id":{"type":"string","description":"Copy existing ID for moves, edits or renames. Omit for new or replacement subjects."},
                    "depth":{"type":"integer","minimum":0,"description":"Preorder. Roots are 0, children one deeper."},
                    "title":{"type":"string"},"markdown":{"type":"string"}
                }
            }}
        }});
        json!({"type":"object","additionalProperties":false,"required":["question"],"properties":{
            "question":{"type":"string","description":"Ask a question or explain the proposed changes and their impact."},
            "options":{"type":"array","items":{"type":"string"},"description":"Feedback only. Omit for approval. Never use options to confirm a save."},
            "draft":{"type":"object","additionalProperties":false,
                "description":"Required for approval. Include only the documents to change. For a goal-only edit supply draft.goal and omit plan.",
                "properties":{
                    "goal":{"type":"string","description":"Complete free-form Markdown goal."},
                    "plan":plan,
                    "restoreGoal":{"type":"integer","description":"Exact goal version to restore instead of providing goal."},
                    "restorePlan":{"type":"integer","description":"Exact plan version to restore instead of providing plan."}
                }
            }
        }})
    }

    /// Publish only resolved content. An absent reply cannot advance this future or approve a write.
    async fn call(&self, _: &mut ToolContext, mut args: Ask) -> Result<Value, Self::Error> {
        nonempty(&args.question).map_err(|e| ToolExecutionError::invalid_args(e.to_string()))?;
        let draft = if let Some(proposal) = &mut args.draft {
            if !args.options.is_empty() {
                return Err(ToolExecutionError::invalid_args(
                    "Omit options when submitting a draft. The app provides approval controls.",
                ));
            }
            Some(
                self.draft(proposal)
                    .await
                    .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))?,
            )
        } else {
            None
        };
        let id = Uuid::new_v4();
        let key = id.to_string();
        let (send, receive) = oneshot::channel();
        self.live.questions.lock().await.insert(id, send);
        let previous_titles = if draft.as_ref().is_some_and(|d| d.plan.is_some()) {
            let context = self.context.lock().await;
            context
                .plan
                .iter()
                .flat_map(|p| &p.nodes)
                .filter_map(|node| node.id.map(|id| (id, node.title.clone())))
                .collect::<std::collections::HashMap<_, _>>()
        } else {
            Default::default()
        };
        self.live.updates.send_modify(|view| {
            view["questions"][&key]=json!({"question":args.question,"options":args.options,"projectId":self.project,
                "draft":draft,"restoreGoal":args.draft.as_ref().and_then(|d|d.restore_goal),
                "restorePlan":args.draft.as_ref().and_then(|d|d.restore_plan),"previousTitles":previous_titles});
        });
        let reply = receive
            .await
            .map_err(|_| ToolExecutionError::other("Question closed without a reply."))?;
        self.live.updates.send_modify(|view| {
            if let Some(map) = view["questions"].as_object_mut() {
                map.remove(&key);
            }
        });
        let mut result = json!(reply);
        result["status"] = json!("not_saved");
        if reply.decision == Decision::Answer {
            result["message"] = json!(
                "Feedback only. No Goal or Plan was saved. To make a requested change, submit a complete draft via ask_user without options for explicit approval."
            );
            // Preserve the actual response even if the estimate could not be extended.
            let recorded: BusinessResult<()> = async {
                let mut db = self.state.pool.acquire().await?;
                crate::storage::study::talk(&mut db, self.thread).await
            }
            .await;
            if let Err(error) = recorded {
                tracing::warn!(thread=%self.thread,%error,"Could not extend study time for the reply");
                result["studyTimeUpdated"] = json!(false);
            }
        }
        if reply.decision == Decision::Approve
            && let Some(draft) = draft
        {
            let mut context = self.context.lock().await;
            let (goal, version) = learning::approve(
                &self.state.pool,
                self.user,
                self.project,
                self.thread,
                &draft,
            )
            .await
            .map_err(|e| {
                ToolExecutionError::other(format!(
                    "Could not confirm save: {e}. Do not retry without a new user decision."
                ))
            })?;
            if goal.is_none() && version.is_none() {
                result["status"] = json!("unchanged");
                return Ok(result);
            }
            if let Some(plan) = draft.plan
                && version.is_some()
            {
                context.plan = Some(plan);
                context.plan_version = version;
                result["nodes"] = json!(context.plan.as_ref().map(|p| {
                    p.nodes
                        .iter()
                        .map(|n| json!({"id":n.id,"title":n.title}))
                        .collect::<Vec<_>>()
                }));
            }
            result["status"] = json!("saved");
            if version == Some(1) {
                crate::workers::authoring::enqueue(&self.state, self.project, self.run).await;
            }
            result["saved"] = json!({"projectId":self.project,"goalVersion":goal.as_ref().map(|g|g.version),"planVersion":version});
            if goal.is_some() {
                context.goal = goal;
            }
        }
        Ok(result)
    }
}

/// The agent can associate this answer with existing subjects, never choose a different message.
pub(super) struct RecordLearning {
    /// Valid subjects come from the disclosed or newly approved plan.
    pub context: Arc<Mutex<Learning>>,
    /// Staged facts travel with the answer until the worker commits it.
    pub items: Arc<Mutex<Vec<Coverage>>>,
}

/// An answer may cover several independent subjects.
#[derive(Deserialize)]
pub(super) struct Record {
    /// Each entry links the current discussion and optionally advances explanation.
    items: Vec<Coverage>,
}

impl Tool for RecordLearning {
    const NAME: &'static str = "record_learning";
    type Args = Record;
    type Output = Value;
    type Error = ToolExecutionError;

    /// A link alone is appropriate for a related follow-up.
    fn description(&self) -> String {
        "Link this answer to relevant current plan nodes. Include progress only for actual teaching in this answer: explaining or explained. Omit progress for a related question. Never infer mastery. Changes commit with the final answer.".into()
    }

    /// Node IDs are scoped to this project's approved tree.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["items"],"properties":{"items":{"type":"array","items":{
            "type":"object","required":["id"],"additionalProperties":false,"properties":{"id":{"type":"string"},"progress":{"type":"string","enum":["explaining","explained"]}}
        }}}})
    }

    /// Do not advance progress for a cancelled or failed answer.
    async fn call(&self, _: &mut ToolContext, args: Record) -> Result<Value, Self::Error> {
        let context = self.context.lock().await;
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
        self.items.lock().await.extend(args.items);
        Ok(json!({"status":"pending_answer"}))
    }
}
