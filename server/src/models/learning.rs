//! Learning plans carry the intended teaching sequence and the learner's approved objectives.
//! A topic's design can guide both a live lesson and a book. Only actual exchanges supply
//! observations about the learner. Neither a design nor explanation progress measures mastery.
use super::{Error, Result, goals::GoalRevision, nonempty};
use schemars::JsonSchema;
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

/// A teachable outcome and the means of making it observable. A chapter can provide
/// the shared case for its sections. A short factual topic needs no separate design.
/// Examples and tasks describe possible instruction, never a record of a learner's work.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct InstructionalDesign {
    /// What a reader should be able to explain, decide or do under the given conditions.
    pub objective: String,
    /// A relevant skill or example the reader has actually supplied, without personal details.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prior_knowledge: String,
    /// Knowledge the reasoning depends on, if any. It may still need to be taught.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prerequisite: String,
    /// A distinction or reasoning step worth making visible, never a diagnosis of the reader.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub difficulty: String,
    /// A concrete representation or example that reveals the difficult distinction.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub demonstration: String,
    /// A changed situation and what an independent explanation or action would demonstrate.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub transfer: String,
}

/// A change in what the reader can explain or attempt. These are teaching
/// intentions, never a record of the learner's activity or the model's reasoning.
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TeachingMove {
    /// A question the next lesson can take up with what the reader knows so far.
    pub question: String,
    /// What the reader can explain after that work and why another question arises.
    pub discovery: String,
}

/// The sequence of questions proposed with the learning plan. The book
/// inherits the approved sequence, independently of its technical guide.
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TeachingOutline {
    /// Why the subject matters to someone pursuing the learning goal.
    pub motivation: String,
    /// The book's central curiosity in everyday language, without assumed experience.
    pub reader_question: String,
    /// Discoveries in reading order. The first question leads into the first
    /// lesson. Several discoveries may belong to one chapter.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[schemars(required)]
    pub progression: Vec<TeachingMove>,
    /// A genuine question left open beyond the course, if any.
    #[serde(default)]
    pub open_question: String,
}

/// One whole proposed or saved plan. Array order fixes the order of siblings.
#[derive(Clone, Serialize, Deserialize, PartialEq, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct Plan {
    /// Markdown describing the overall learning path.
    pub overview: String,
    /// Reviewed alongside the syllabus. Older plans rely on the manuscript planner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dialogue: Option<TeachingOutline>,
    /// A child follows its parent or another child subtree at the same level.
    pub nodes: Vec<Node>,
}

/// The same subject keeps its identity through reordering, editing and reparenting.
#[derive(Clone, Serialize, Deserialize, PartialEq, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct Node {
    /// Omitted for a new topic, assigned before the user previews the proposal.
    #[schemars(skip)]
    pub id: Option<Uuid>,
    /// Zero for a root, otherwise one more than the closest preceding parent.
    pub depth: usize,
    /// Short display name for the subject.
    pub title: String,
    /// Reader-facing scope, including any topic details beyond the teaching design.
    pub markdown: String,
    /// An approved teaching choice for this subject. Older plans and outline-only topics omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<InstructionalDesign>,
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

/// The edition displayed to the reader describes teaching impact, independent of snapshot IDs.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Impact {
    #[default]
    Patch,
    Minor,
    Major,
}

impl Impact {
    /// A single approval advances only the highest changed component, regardless of wording.
    pub fn of(goal_changed: bool, plan_changed: bool) -> Self {
        if goal_changed {
            Self::Major
        } else if plan_changed {
            Self::Minor
        } else {
            Self::Patch
        }
    }
    /// Apply the same arithmetic to proposals, editorial decisions and saved revisions.
    pub fn next(self, current: &str) -> Result<String> {
        let semver::Version {
            major,
            minor,
            patch,
            ..
        } = semver::Version::parse(current).map_err(anyhow::Error::from)?;
        Ok(match self {
            Self::Major => semver::Version::new(major + 1, 0, 0),
            Self::Minor => semver::Version::new(major, minor + 1, 0),
            Self::Patch => semver::Version::new(major, minor, patch + 1),
        }
        .to_string())
    }
}

/// A server-generated version preview is bound to the same decision as the learning draft.
#[derive(Serialize, Deserialize)]
pub(crate) struct Release {
    /// Published edition at the time of the request.
    pub from: String,
    /// Edition shown in the confirmation card.
    pub to: String,
    /// Highest level affected by this batch.
    pub impact: Impact,
}

/// Current project context shared by the project reader and the model.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Learning {
    /// None before the first published textbook.
    pub edition: Option<String>,
    /// Title of the current edition, used to review the scope of a proposed revision.
    pub book_title: Option<String>,
    /// Durable experience and teaching preferences shared across this account's projects.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub personal_profile: String,
    /// Project-specific learner experience and preferences, kept separate from outcomes.
    #[serde(default)]
    pub audience: String,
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
    /// Standalone editorial brief approved as a unit, independent of final publication.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub revisions: Vec<super::textbook::RevisionRequest>,
    /// A first manuscript title or a replacement shown beside the previous title.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub book_title: Option<String>,
    /// Reader-visible title at the time of the proposal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_book_title: Option<String>,
    /// Only published textbooks have a public version to advance.
    pub release: Option<Release>,
    /// Version shown to the agent, absent before first creation.
    pub goal_version: Option<i64>,
    /// Current plan version used to prepare the tree.
    pub plan_version: Option<i64>,
    /// Complete replacement Markdown or no goal change.
    pub goal: Option<String>,
    /// Complete replacement tree or no plan change.
    pub plan: Option<Plan>,
}

/// A tutor's observation about a single learner attempt, attached to the originating
/// discussion. It describes the work and available help, never a proficiency rating.
/// The learner's actual words remain in the linked conversation.
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct LearningEvidence {
    /// Specific reasoning, prediction or action supplied by the learner in this turn.
    pub work: String,
    /// A relevant hint or worked step already given. Absence does not establish independence.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub support: String,
}

/// A run can address multiple nodes independently of the selected focus.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Coverage {
    /// Stable subject in the plan supplied for this turn.
    pub id: Uuid,
    /// Omit for a related question without further explanation.
    pub progress: Option<Progress>,
    /// Omitted for questions, editorial feedback, reading and tutor-only demonstrations.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<LearningEvidence>,
    /// Optional learner-facing prompt for a later visit. Older checkpoints omit it.
    #[serde(
        default,
        rename = "nextQuestion",
        skip_serializing_if = "Option::is_none"
    )]
    pub next_question: Option<String>,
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
    /// The goal warning must be acknowledged separately from a normal draft approval.
    #[serde(default, skip_serializing, rename = "confirmGoal")]
    pub confirm_goal: bool,
    /// A separate, explicit commission. It must never enter a tool reply or prompt.
    #[serde(default, skip_serializing, rename = "writeDraft")]
    pub write_draft: Option<super::drafting::Author>,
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
            dialogue: None,
            nodes: (0..150)
                .map(|depth| Node {
                    id: None,
                    depth,
                    title: format!("Part {depth}"),
                    markdown: "Content".into(),
                    design: None,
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
