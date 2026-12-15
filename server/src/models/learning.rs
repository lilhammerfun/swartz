//! Learning drafts use a preorder list so arbitrary depth does not require recursive model schemas.
use super::{Error, Result, goals::GoalRevision, nonempty};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use uuid::Uuid;

/// The Learning panel requests project context for a new chat. This hint never
/// approves a draft or changes any project fact.
#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LearningRequest {
    Goal,
    Plan,
    Continue,
}

/// One whole proposed or saved plan. Array order fixes the order of siblings.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Plan {
    /// Markdown describing the overall learning path.
    pub overview: String,
    /// A child follows its parent or another child subtree at the same level.
    pub nodes: Vec<Node>,
}

/// The same subject keeps its identity through reordering, editing and reparenting.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Node {
    /// Omitted for a new topic, assigned before the user previews the proposal.
    pub id: Option<Uuid>,
    /// Zero for a root, otherwise one more than the closest preceding parent.
    pub depth: usize,
    /// Short display name for the subject.
    pub title: String,
    /// Markdown describing what to learn here.
    pub markdown: String,
}

impl Plan {
    /// Resolve new identities and reject missing parents, duplicates or foreign identities.
    pub fn prepare(&mut self, previous: Option<&Self>) -> Result<()> {
        if self.nodes.is_empty() {
            return Err(Error::Invalid("empty_plan"));
        }
        let existing: HashSet<_> = previous
            .into_iter()
            .flat_map(|p| p.nodes.iter().filter_map(|n| n.id))
            .collect();
        let mut seen = HashSet::new();
        let mut next_depth = 0;
        for node in &mut self.nodes {
            nonempty(&node.title)?;
            if node.depth > next_depth {
                return Err(Error::Invalid("missing_parent"));
            }
            next_depth = node.depth + 1;
            if let Some(id) = node.id {
                if !existing.contains(&id) || !seen.insert(id) {
                    return Err(Error::Invalid("invalid_node_identity"));
                }
            } else {
                node.id = Some(Uuid::new_v4());
            }
        }
        Ok(())
    }

    /// Only active nodes can be selected or marked for skipping.
    pub fn contains(&self, id: Uuid) -> bool {
        self.nodes.iter().any(|node| node.id == Some(id))
    }
}

/// Current project context shared by the project reader and the model.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Learning {
    /// Latest approved goal or no goal.
    pub goal: Option<GoalRevision>,
    /// Current plan number, absent exactly when the plan is absent.
    pub plan_version: Option<i64>,
    /// Whole outline in display order.
    pub plan: Option<Plan>,
    /// The one project-wide selection, independent of discussion topics.
    pub focus: Option<Uuid>,
    /// Per-node explanation and skip facts, keyed by stable node ID.
    pub states: Value,
    /// Most recent linked exchange for the focus across live project chats, if any.
    pub last_discussion: Option<Value>,
}

/// A single decision covers exactly the non-null snapshots in the preview.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Draft {
    /// Version shown to the agent, absent before first creation.
    pub goal_version: Option<i64>,
    /// Current plan version used to prepare the tree.
    pub plan_version: Option<i64>,
    /// Complete replacement Markdown or no goal change.
    pub goal: Option<String>,
    /// Complete replacement tree or no plan change.
    pub plan: Option<Plan>,
}

/// A run can address multiple nodes independently of the selected focus.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Coverage {
    /// Stable subject in the plan supplied for this turn.
    pub id: Uuid,
    /// Omit for a related question without further explanation.
    pub progress: Option<Progress>,
}

/// Explanation is an agent action and never measures student mastery.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Progress {
    Explaining,
    Explained,
}

/// The browser answers an existing question and cannot substitute a different document.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Reply {
    /// Only an explicit approval authorizes the whole preview.
    pub decision: Decision,
    /// A selected option or free-form guidance to the agent.
    #[serde(default)]
    pub feedback: String,
}

/// Feedback (including a selected option) never authorizes a review.
#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Decision {
    Answer,
    #[serde(untagged)]
    Review(super::approval::Decision),
}
#[cfg(test)]
mod tests {
    //! Check structural identity rules independently of model wording.
    use super::*;

    /// Moving a topic keeps its identity. Missing parents, duplicate IDs and invented IDs fail.
    #[test]
    fn plan_identity() {
        let mut plan = Plan {
            overview: String::new(),
            nodes: (0..150)
                .map(|depth| Node {
                    id: None,
                    depth,
                    title: format!("Part {depth}"),
                    markdown: "Content".into(),
                })
                .collect(),
        };
        plan.prepare(None).unwrap();
        let mut moved = plan.clone();
        moved.nodes[149].depth = 0;
        moved.nodes[149].title = "Renamed".into();
        moved.prepare(Some(&plan)).unwrap();
        assert_eq!(plan.nodes[149].id, moved.nodes[149].id);
        moved.nodes[1].depth = 2;
        assert!(moved.prepare(Some(&plan)).is_err());
        moved.nodes[1].depth = 1;
        moved.nodes[1].id = plan.nodes[0].id;
        assert!(moved.prepare(Some(&plan)).is_err());
        moved.nodes[1].id = Some(Uuid::new_v4());
        assert!(moved.prepare(Some(&plan)).is_err());
    }
}
