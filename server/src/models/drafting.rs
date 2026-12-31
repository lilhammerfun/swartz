//! A learner commissions an approved outline, independently of any conversation.
//! The working copy owns teaching decisions and prose. Temporal owns execution,
//! operator commands and waiting. Only a finished proposal can become an edition.
use super::{
    Error, Result,
    learning::{Impact, Plan, TeachingOutline},
    nonempty,
    textbook::{Body, Change, Edit, Manuscript, Proposal, Section},
    web::WebConnection,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

/// The scope authorized by a library request or the plan decision transaction.
pub(crate) struct Scope {
    /// First title approved in chat. Otherwise the planner names the manuscript.
    pub initial_title: Option<String>,
    /// Chat can carry a newer staged profile. Standalone requests read it under the project lock.
    pub audience: Option<Audience>,
    /// Zero before edition one. A plan approval already locked and checked the edition.
    pub version: Option<i64>,
    /// Project plan revision, starting at one.
    pub plan: i64,
    /// Optional objective revision, absent before the first goal.
    pub goal: Option<i64>,
}

/// A retry acknowledges a specific failure. Replaying a button press must
/// never authorize a second billable attempt after a later failure.
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Command {
    Pause,
    Resume,
    Cancel,
    Retry { failure: u32 },
    Prioritize { chapter: Uuid },
}

/// Private teaching context fixed for a commission and kept out of the published manuscript.
#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(crate) struct Audience {
    /// Transferable experience and preferences from the owner's personal profile.
    pub personal: String,
    /// More specific learning context from the project, if supplied.
    pub project: String,
}

/// Comparable commissions share a writing mode, scope and research permission.
/// A goal adaptation must review the outline before the writer can select changes.
#[derive(Serialize, Deserialize)]
pub(crate) struct Workload {
    /// Keep a resumed assignment separate from a fresh design.
    pub kind: WritingKind,
    /// Open headings including chapter introductions, or all headings for review.
    pub sections: i32,
    /// Whether public research can add requests during writing.
    pub research: bool,
}

/// Distinguish the work authorized before the first paid model call.
#[derive(Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "camelCase")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub(crate) enum WritingKind {
    New,
    /// A sample uses the full course plan but only one writing assignment.
    Opening,
    /// A sample comprising the first root and its entire subtree.
    FirstChapter,
    Fill,
    Resume,
    Adapt,
    ResumeAdapt,
    Rewrite,
    ResumeRewrite,
}

/// Aggregate model usage for a matching workload. Older pending approvals
/// without percentiles remain answerable but cannot supply a curve.
#[derive(Default, Serialize, Deserialize, sqlx::FromRow)]
#[serde(default)]
pub(crate) struct Distribution {
    /// Completed commissions in the preceding 30 days, counting retries within each job.
    pub count: i64,
    /// Total tokens from P5 to P95 in five-percentile steps, rounded to two significant digits.
    pub percentiles: Vec<i64>,
}

/// The exact model and optional public research grant displayed at confirmation.
/// The connection reference never contains an API key.
#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Author {
    /// An existing connection belonging to the learner.
    pub connection_id: Uuid,
    /// Provider model chosen for the whole commission, including retries.
    pub model_id: String,
    /// Absent means the author has no permission to use web tools.
    pub web_connection: Option<WebConnection>,
    /// Allow the planner to select replacements for a changed goal.
    #[serde(default)]
    pub adapt: bool,
    /// Explicit consent to replace every section of a published book.
    #[serde(default)]
    pub rewrite: bool,
    /// For a new book, commission only its opening and require review.
    #[serde(default)]
    pub opening_only: bool,
    /// Mutually exclusive with an opening passage and full-book modes.
    #[serde(default)]
    pub first_chapter_only: bool,
}

impl Author {
    /// Both preview scopes preserve the entire plan and only fund part of it.
    fn sample(&self) -> bool {
        self.opening_only || self.first_chapter_only
    }

    /// A sample always goes to review, including a project's first commission.
    pub fn requires_review(&self, setting: Option<bool>, published: bool) -> bool {
        self.sample() || setting.unwrap_or(published)
    }
}

/// The planner chooses a title for an untitled book and a shared editorial map.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Design {
    /// A reader-facing title in the language of the approved course.
    pub title: String,
    /// Knowledge map of dependencies, terminology and where explanations belong.
    pub guide: String,
    /// Course-specific choices that survive a restart until publication.
    pub brief: Brief,
}

/// Editorial choices needed across chapters, kept out of reading history.
#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Brief {
    /// Suggested first objective only for a project without a recorded goal.
    #[serde(default)]
    pub objective: String,
    /// Reader-facing summary for the review and revision history.
    pub reason: String,
    /// One root section key per discovery, in the order of the approved
    /// progression. Only the assignment is saved, never a second outline.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[schemars(required)]
    pub discovery_chapters: Vec<String>,
    /// Earlier chapters required before a priority chapter can be taught.
    #[serde(default)]
    pub prerequisites: Vec<Dependency>,
    /// Existing section keys that need new explanations for the changed goal.
    #[serde(default)]
    pub revise: Vec<String>,
}

/// An optional prerequisite between two chapter keys in reading order.
#[derive(Deserialize, Serialize, JsonSchema)]
pub(crate) struct Dependency {
    /// Key of the chapter that depends on earlier instruction.
    pub chapter: String,
    /// Required earlier chapter keys.
    pub requires: Vec<String>,
}

/// Read only outstanding keys from pre-upgrade checkpoints. The old
/// preparer's prose is deliberately discarded and never reaches an author.
#[derive(Deserialize, Serialize)]
struct PendingChapter {
    /// Unwritten sections or append operations still owed by the old worker.
    lessons: Vec<PendingPart>,
}

/// One outstanding group in an older manuscript.
#[derive(Deserialize, Serialize)]
struct PendingPart {
    /// Stable working-copy keys, independent of printed section numbers.
    keys: Vec<String>,
}

/// Sparse prose response using the same body and link format as editorial changes.
#[derive(Deserialize, JsonSchema)]
pub(crate) struct Prose {
    /// Explanations for this assignment, or the next passage of a split topic.
    pub changes: Vec<Body>,
    /// A partially written heading requiring more space in the next response.
    /// Omit for complete headings, even if subsequent headings are still empty.
    #[serde(default, rename = "continueKey")]
    pub continue_key: Option<String>,
}

/// Private work in progress. Authoring never modifies learning facts.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Draft {
    /// Cost and research permissions bound to this particular commission.
    pub author: Author,
    /// Fixed when the job is admitted. Missing on pre-profile work in progress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audience: Option<Audience>,
    /// Scope frozen at admission, absent for a plan without a goal.
    pub goal_version: Option<i64>,
    /// Approved revision, checked again before each new paid operation.
    pub plan_version: i64,
    /// Stable working identities, published content and new partial prose.
    pub book: Manuscript,
    /// None until the knowledge map has been allocated to the approved chapters.
    pub brief: Option<Brief>,
    /// Pending keys only for pre-upgrade drafts. New commissions need no
    /// per-chapter planning state.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    chapters: BTreeMap<Uuid, PendingChapter>,
    /// Partially written sections that must be appended to after a checkpoint.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub unfinished: BTreeSet<Uuid>,
}

/// A stopped commission retains exactly one manuscript. A review superseded by
/// a plan change is already complete and contains no old model authorization.
#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum Saved {
    Working(Draft),
    Reviewed(Proposal),
}

/// A compact description of the next teaching operation, safe for workflow history.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Step {
    /// Plan the reader's progression before seeing examples in the syllabus.
    Outline,
    /// Allocate explanations in light of both the outline and the syllabus.
    Design,
    /// Decode outstanding activities in old Temporal histories only.
    Prepare {
        chapter: Uuid,
    },
    Write {
        chapter: Uuid,
        section: Uuid,
    },
    Publish,
}

/// Pending delivery from a committed book transaction. The worker clears
/// exactly the request it sent, never a newer cancellation for the same job.
#[derive(Clone, Copy, Debug, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub(crate) enum Delivery {
    Start,
    Cancel,
}

impl Draft {
    /// Use the same assignment rules in the confirmation and the funded job.
    pub fn workload(&self, published: bool, resumed: bool) -> Workload {
        let kind = match (self.author.adapt, resumed, published) {
            _ if self.author.opening_only => WritingKind::Opening,
            _ if self.author.first_chapter_only => WritingKind::FirstChapter,
            (_, true, _) if self.author.rewrite && self.brief.is_some() => {
                WritingKind::ResumeRewrite
            }
            _ if self.author.rewrite => WritingKind::Rewrite,
            (true, true, _) => WritingKind::ResumeAdapt,
            (true, false, _) => WritingKind::Adapt,
            (false, true, _) => WritingKind::Resume,
            (false, false, true) => WritingKind::Fill,
            (false, false, false) => WritingKind::New,
        };
        let sections = self
            .book
            .sections
            .iter()
            .filter(|s| self.author.adapt || self.needs_text(s))
            .count();
        Workload {
            kind,
            sections: sections as i32,
            research: self.author.web_connection.is_some(),
        }
    }

    /// Seed the book from its published head and fill remaining gaps from the
    /// stopped copy. Published text always wins when an intervening edit exists.
    pub fn begin(
        plan: &Plan,
        plan_version: i64,
        goal_version: Option<i64>,
        published: Option<(i64, Manuscript)>,
        stopped: Option<(i64, Saved)>,
        author: Author,
    ) -> Result<Self> {
        if (author.opening_only && author.first_chapter_only)
            || (author.sample() && (author.adapt || author.rewrite || published.is_some()))
        {
            return Err(Error::Invalid("invalid_book_edit"));
        }
        if author.rewrite && (author.adapt || published.is_none()) {
            return Err(Error::Invalid("invalid_book_edit"));
        }
        let version = published.as_ref().map_or(0, |(v, _)| *v);
        let mut unfinished = BTreeSet::new();
        let previous = match stopped {
            Some((base, Saved::Working(mut prior))) => {
                if base == version
                    && prior.plan_version == plan_version
                    && prior.goal_version == goal_version
                    && prior.author.adapt == author.adapt
                    && prior.author.rewrite == author.rewrite
                    && prior.author.opening_only == author.opening_only
                    && prior.author.first_chapter_only == author.first_chapter_only
                {
                    // Reuse the exact working copy, including any paid replacements
                    // of published text. Only the new grant can authorize more calls.
                    prior.author = author;
                    return Ok(prior);
                }
                // Never supersede a stopped full manuscript with a sample.
                if author.sample() {
                    return Err(Error::Conflict("draft_updating"));
                }
                for section in &prior.book.sections {
                    if prior.needs_text(section)
                        && !section.markdown.is_empty()
                        && !prior.revising(section)
                    {
                        unfinished.insert(section.id);
                    }
                }
                (!prior.book.title.is_empty()).then_some(prior.book)
            }
            Some((_, Saved::Reviewed(_))) if author.sample() => {
                return Err(Error::Conflict("draft_updating"));
            }
            Some((_, Saved::Reviewed(proposal))) => Some(proposal.manuscript),
            None => None,
        };
        let mut book = match (published, previous) {
            (None, None) => Manuscript::planned(plan)?,
            (None, Some(mut old)) | (Some((_, mut old)), None) => {
                old.follow_plan(plan)?;
                old
            }
            (Some((_, mut head)), Some(mut old)) => {
                // Align both snapshots by node ID before transferring missing
                // passages. The published key and heading remain authoritative.
                head.follow_plan(plan)?;
                old.follow_plan(plan)?;
                for (target, saved) in head.sections.iter_mut().zip(old.sections) {
                    if target.markdown.trim().is_empty() && !saved.markdown.is_empty() {
                        *target = Section {
                            key: target.key.clone(),
                            ..saved
                        };
                    } else {
                        unfinished.remove(&target.id);
                    }
                }
                head
            }
        };
        // Reuse the approved progression. A legacy plan or a new goal that
        // supersedes the original inquiry needs its own outline before design.
        if author.adapt || plan.dialogue.is_none() {
            book.dialogue = None;
        }
        unfinished.retain(|id| book.sections.iter().any(|s| s.id == *id));
        Ok(Self {
            author,
            audience: None,
            goal_version,
            plan_version,
            book,
            brief: None,
            chapters: BTreeMap::new(),
            unfinished,
        })
    }

    /// Apply a teaching design without renaming an existing edition or permitting
    /// implicit rewrites of already written sections.
    pub fn design(&mut self, mut design: Design) -> Result<()> {
        if self.book.title.is_empty() {
            nonempty(&design.title)?;
            self.book.title = design.title;
        }
        nonempty(&design.brief.reason)?;
        if self.goal_version.is_none() {
            nonempty(&design.brief.objective)?;
        }
        if self.author.rewrite {
            // The approved scope determines coverage. Each saved replacement consumes
            // its key through the same checkpoint as a selective revision.
            design.brief.revise = self
                .book
                .sections
                .iter()
                .filter(|s| !s.markdown.trim().is_empty())
                .map(|s| s.key.clone())
                .collect();
        } else if !self.author.adapt {
            design.brief.revise.clear();
        }
        self.book.guide = design.guide;
        self.brief = Some(design.brief);
        Ok(())
    }

    /// Project the approved inquiry onto this chapter. An unresolved key
    /// elsewhere must not expose later discoveries here. Keep the full
    /// outline in the book and preserve legacy drafts without an allocation.
    pub fn chapter_dialogue(&self, chapter: Uuid) -> Option<TeachingOutline> {
        let mut dialogue = self.book.dialogue.clone()?;
        let root = self.sections(chapter).first()?;
        if let Some(brief) = &self.brief
            && brief.discovery_chapters.len() == dialogue.progression.len()
        {
            dialogue.progression = dialogue
                .progression
                .into_iter()
                .zip(&brief.discovery_chapters)
                .filter_map(|(step, key)| (*key == root.key).then_some(step))
                .collect();
        }
        if self
            .book
            .sections
            .iter()
            .rfind(|s| s.level == 1)
            .is_some_and(|last| last.id != chapter)
        {
            dialogue.open_question.clear();
        }
        Some(dialogue)
    }

    /// Return one complete chapter in preorder, including its introductory heading.
    pub fn sections(&self, root: Uuid) -> &[Section] {
        let sections = &self.book.sections;
        let Some(start) = sections.iter().position(|s| s.id == root && s.level == 1) else {
            return &[];
        };
        let len = 1 + sections[start + 1..]
            .iter()
            .take_while(|s| s.level > 1)
            .count();
        &sections[start..start + len]
    }

    /// Only a planned replacement can overwrite text on the first passage.
    pub fn revising(&self, section: &Section) -> bool {
        self.brief
            .as_ref()
            .map_or(self.author.rewrite, |b| b.revise.contains(&section.key))
    }

    /// Planning sees the full course. Scheduling, billing and progress use
    /// the same prefix, including nested headings of a chapter sample.
    pub fn writing_scope(&self) -> &[Section] {
        let sections = &self.book.sections;
        if self.author.opening_only {
            &sections[..sections.len().min(1)]
        } else if self.author.first_chapter_only && !sections.is_empty() {
            self.sections(sections[0].id)
        } else {
            sections
        }
    }

    /// A pending continuation keeps its section open even when earlier parts are readable.
    pub fn needs_text(&self, s: &Section) -> bool {
        if self.author.sample() && !self.writing_scope().iter().any(|h| h.id == s.id) {
            return false;
        }
        s.markdown.trim().is_empty()
            || self.revising(s)
            || self.unfinished.contains(&s.id)
            || self
                .chapters
                .values()
                .any(|c| c.lessons.iter().any(|l| l.keys.contains(&s.key)))
    }

    /// The first passage introduces the course whether or not it has a
    /// heading of its own. Appending to a saved passage must not restart it.
    pub fn opens_book(&self, chapter: Uuid) -> bool {
        self.book.sections.first().is_some_and(|root| {
            root.id == chapter && (root.markdown.trim().is_empty() || self.revising(root))
        })
    }

    /// Only an explicit preview or a parent with lessons below it gets
    /// a separate introduction. A flat chapter teaches in the same response.
    pub fn introduction_only(&self, chapter: Uuid) -> bool {
        self.opens_book(chapter) && (self.author.opening_only || self.sections(chapter).len() > 1)
    }

    /// Resolve the same scope for the prompt and for applying paid text.
    /// Once the opening is on the page, all remaining siblings share a pass.
    pub fn assignment(&self, chapter: Uuid) -> impl Iterator<Item = &Section> {
        let introduction_only = self.introduction_only(chapter);
        self.sections(chapter)
            .iter()
            .filter(move |s| (!introduction_only || s.id == chapter) && self.needs_text(s))
    }

    /// Forecast one response per pending chapter plus any separate book opening.
    /// Partial responses are accounted for on the next checkpoint.
    pub fn remaining_requests(&self) -> Option<usize> {
        self.brief.as_ref()?;
        Some(
            self.book
                .sections
                .iter()
                .filter(|s| s.level == 1)
                .map(|root| {
                    let mut pending = self.sections(root.id).iter().filter(|s| self.needs_text(s));
                    usize::from(pending.next().is_some())
                        + usize::from(self.introduction_only(root.id) && pending.next().is_some())
                })
                .sum(),
        )
    }

    /// Priority changes writing order only. Follow earlier prerequisites first,
    /// then return to ordinary reading order once the requested chapter is ready.
    pub fn next(&self, priority: Option<Uuid>) -> Step {
        let Some(brief) = &self.brief else {
            return if self.book.dialogue.is_some() {
                Step::Design
            } else {
                Step::Outline
            };
        };
        let pending: Vec<_> = self
            .book
            .sections
            .iter()
            .filter(|root| root.level == 1)
            .filter_map(|root| {
                self.assignment(root.id)
                    .next()
                    .map(|section| (root, section))
            })
            .collect();
        if pending.is_empty() {
            return Step::Publish;
        }
        let mut index = pending
            .iter()
            .position(|(s, _)| Some(s.id) == priority)
            .unwrap_or(0);
        while let Some(earlier) = pending[..index].iter().position(|(s, _)| {
            brief
                .prerequisites
                .iter()
                .any(|p| p.chapter == pending[index].0.key && p.requires.contains(&s.key))
        }) {
            index = earlier;
        }
        let (chapter, section) = pending[index];
        Step::Write {
            chapter: chapter.id,
            section: section.id,
        }
    }

    /// Confine an edit to its assignment, preserving evidence and cross-links
    /// when a long topic receives an additional passage. No discussion is invented.
    pub fn write(&mut self, chapter: Uuid, mut prose: Prose, depth: i32) -> Result<()> {
        let introduction_only = self.introduction_only(chapter);
        if prose.changes.is_empty() {
            return Err(Error::Invalid("incomplete_book_edit"));
        }
        // A writer may volunteer changes to other chapters. Keep paid text
        // for the assignment, but never apply those unrequested replacements
        // or mark their lessons complete. An entirely misdirected edit fails.
        prose
            .changes
            .retain(|body| self.assignment(chapter).any(|s| s.key == body.key));
        if prose.changes.is_empty() {
            return Err(Error::Invalid("unknown_section"));
        }
        let brief = self.brief.as_mut().ok_or(Error::Conflict("book_changed"))?;
        // Transfer any legacy continuations to the same set used by new authors.
        if let Some(saved) = self.chapters.remove(&chapter) {
            for key in saved.lessons.into_iter().flat_map(|part| part.keys) {
                if let Some(s) = self
                    .book
                    .sections
                    .iter()
                    .find(|s| s.key == key && !s.markdown.is_empty())
                {
                    self.unfinished.insert(s.id);
                }
            }
        }
        for body in &mut prose.changes {
            nonempty(&body.markdown)?;
            let s = self
                .book
                .sections
                .iter()
                .find(|s| s.key == body.key)
                .ok_or(Error::Invalid("unknown_section"))?;
            if !s.markdown.is_empty() && !brief.revise.contains(&s.key) {
                body.markdown = format!("{}\n\n{}", s.markdown, body.markdown);
                body.evidence = format!("{}\n{}", s.evidence, body.evidence)
                    .trim()
                    .to_string();
                body.see_also.extend(
                    self.book
                        .sections
                        .iter()
                        .filter(|other| s.see_also.contains(&other.id))
                        .map(|other| other.key.clone()),
                );
            }
            brief.revise.retain(|k| k != &body.key);
            if !introduction_only && prose.continue_key.as_ref() == Some(&body.key) {
                self.unfinished.insert(s.id);
            } else {
                self.unfinished.remove(&s.id);
            }
        }
        let edit = Edit::lesson(prose.changes, brief.reason.clone());
        if let Change::Revised(p) = Manuscript::edit(Some(&self.book), edit, &[], depth)? {
            self.book = p.manuscript;
        }
        Ok(())
    }

    /// Transfer the complete work into the same review and publication flow as
    /// a normal edit. A body-only commission never changes the approved outline.
    pub fn proposal(self) -> Result<Proposal> {
        let brief = self.brief.ok_or(Error::Conflict("book_changed"))?;
        Ok(Proposal {
            proposed_at: None,
            goal_version: self.goal_version,
            plan_version: Some(self.plan_version),
            initial_goal: self.goal_version.is_none().then_some(brief.objective),
            initial_plan: None,
            bump: Impact::Patch,
            manuscript: self.book,
            reason: brief.reason,
            impact: String::new(),
        })
    }
}

#[cfg(test)]
mod tests {
    //! Exercise the boundaries between stable topics, independent writing
    //! assignments, the saved working copy and an existing published edition.
    use super::*;
    use serde_json::{Value, json};

    /// Three chapters, the first with a distinct introduction and a subsection.
    fn course() -> Plan {
        serde_json::from_value(json!({"overview":"Delivery routes","nodes":[
            {"id":Uuid::new_v4(),"depth":0,"title":"A map","markdown":"Model the network"},
            {"id":Uuid::new_v4(),"depth":1,"title":"Direction","markdown":"One-way travel"},
            {"id":Uuid::new_v4(),"depth":0,"title":"Storage","markdown":"Choose a representation"},
            {"id":Uuid::new_v4(),"depth":0,"title":"Routes","markdown":"Find a path"}
        ]}))
        .unwrap()
    }

    /// A fresh grant always replaces the previous connection on continuation.
    fn author(adapt: bool) -> Author {
        Author {
            connection_id: Uuid::new_v4(),
            model_id: "fixture".into(),
            web_connection: None,
            adapt,
            rewrite: false,
            opening_only: false,
            first_chapter_only: false,
        }
    }

    /// Save the first paid response without mapping any chapters.
    fn outline(draft: &mut Draft) {
        assert_eq!(draft.next(None), Step::Outline);
        draft.book.dialogue = Some(
            serde_json::from_value(json!({
                "motivation":"Find a route","readerQuestion":"Which way?",
                "authorApproach":"Compare two paths","readerAttention":"Count hops",
                "progression":[{"question":"Which is shorter?","guidance":"Trace both paths.",
                    "discovery":"A route with fewer hops can still be longer."}]
            }))
            .unwrap(),
        );
    }

    /// Supply a reader progression before mapping chapters to a course brief.
    fn design(draft: &mut Draft) {
        outline(draft);
        assert_eq!(draft.next(None), Step::Design);
        draft
            .design(
                serde_json::from_value(json!({
                    "title":"Routes","guide":"Use a common network",
                    "brief":{"reason":"Explain routes","revise":["n1"],
                     "prerequisites":[{"chapter":"n4","requires":["n1"]}]}
                }))
                .unwrap(),
            )
            .unwrap();
    }

    /// A single-heading first chapter can span responses. Resume at the
    /// saved passage without introducing the course or advancing the grant.
    #[test]
    fn flat_chapter_continues_after_the_introduction() {
        let mut plan = course();
        plan.nodes.remove(1);
        let first = plan.nodes[0].id.unwrap();
        let mut grant = author(false);
        grant.first_chapter_only = true;
        let mut draft = Draft::begin(&plan, 1, Some(1), None, None, grant).unwrap();
        design(&mut draft);
        assert!(draft.opens_book(first));
        assert!(!draft.introduction_only(first));
        assert_eq!(draft.remaining_requests(), Some(1));
        let mut start = prose(json!([{"key":"n1","markdown":"Choose a destination."}]));
        start.continue_key = Some("n1".into());
        draft.write(first, start, 2).unwrap();
        let mut resumed: Draft = serde_json::from_value(json!(draft)).unwrap();
        assert!(!resumed.opens_book(first));
        assert_eq!(resumed.remaining_requests(), Some(1));
        assert_eq!(resumed.assignment(first).next().unwrap().id, first);
        resumed
            .write(
                first,
                prose(json!([{"key":"n1","markdown":"Trace the route."}])),
                2,
            )
            .unwrap();
        assert_eq!(
            resumed.book.sections[0].markdown,
            "Choose a destination.\n\nTrace the route."
        );
        assert!(resumed.book.sections[1].markdown.is_empty());
        assert_eq!(resumed.next(None), Step::Publish);

        let mut sample = author(false);
        sample.opening_only = true;
        let opening = Draft::begin(&plan, 1, Some(1), None, None, sample).unwrap();
        assert!(opening.introduction_only(first));
    }

    /// The same approved outline can serve several chapters. A checkpoint
    /// carries the allocation, while a missing mapping must not lose content.
    #[test]
    fn chapter_inquiry_survives_resume_without_editing_the_outline() {
        let mut draft = Draft::begin(&course(), 1, Some(1), None, None, author(false)).unwrap();
        design(&mut draft);
        draft.book.dialogue.as_mut().unwrap().open_question = "What about tolls?".into();
        let original = draft.book.dialogue.clone().unwrap();
        let first = draft.book.sections[0].id;
        let last = draft.book.sections[3].id;
        assert_eq!(draft.chapter_dialogue(last).unwrap(), original);
        draft.brief.as_mut().unwrap().discovery_chapters = vec!["n1".into()];
        let saved = serde_json::to_value(&draft).unwrap();
        let resumed: Draft = serde_json::from_value(saved).unwrap();
        let start = resumed.chapter_dialogue(first).unwrap();
        assert_eq!(start.progression, original.progression);
        assert!(start.open_question.is_empty());
        let end = resumed.chapter_dialogue(last).unwrap();
        assert!(end.progression.is_empty());
        assert_eq!(end.open_question, original.open_question);
        assert_eq!(resumed.book.dialogue, Some(original));
    }

    /// A saved outline survives a worker restart and a renewed grant. Reuse
    /// that paid result without repeating the isolated planning call.
    #[test]
    fn resume_before_knowledge_design() {
        let plan = course();
        let mut draft = Draft::begin(&plan, 1, Some(1), None, None, author(false)).unwrap();
        outline(&mut draft);
        let saved = serde_json::from_value(serde_json::to_value(&draft).unwrap()).unwrap();
        let resumed =
            Draft::begin(&plan, 1, Some(1), None, Some((0, saved)), author(false)).unwrap();
        assert_eq!(resumed.next(None), Step::Design);
        assert_eq!(resumed.book.dialogue, draft.book.dialogue);
    }

    /// A shared opening and a continuation use independent response budgets.
    fn split(plan: &Plan) -> Draft {
        let mut draft = Draft::begin(plan, 1, Some(1), None, None, author(false)).unwrap();
        design(&mut draft);
        let root = plan.nodes[0].id.unwrap();
        draft
            .write(
                root,
                prose(json!([
                    {"key":"n1","markdown":"A station."},
                    {"key":"n2","markdown":"Premature."},
                    {"key":"n4","markdown":"Outside the grant."}
                ])),
                2,
            )
            .unwrap();
        assert!(draft.book.sections[1].markdown.is_empty());
        let mut first = prose(json!([
            {"key":"n2","markdown":"One way.","evidence":"A to B","seeAlso":["n1"]}
        ]));
        first.continue_key = Some("n2".into());
        draft.write(root, first, 2).unwrap();
        draft
    }

    /// Reuse the actual model transport shape for sparse section updates.
    fn prose(changes: Value) -> Prose {
        serde_json::from_value(json!({"changes":changes})).unwrap()
    }

    /// Older working copies must retain pending append operations without
    /// reviving the preparer or carrying over its narrative instructions.
    #[test]
    fn resume_prepared_chapter() {
        let plan = course();
        let root = plan.nodes[0].id.unwrap();
        let mut saved = serde_json::to_value(split(&plan)).unwrap();
        saved.as_object_mut().unwrap().remove("unfinished");
        saved["chapters"] = json!({(root.to_string()):{
            "material":"Retired notes","lessons":[{"keys":["n2"],"focus":"A turn"}]
        }});
        let mut draft: Draft = serde_json::from_value(saved).unwrap();
        assert_eq!(draft.remaining_requests(), Some(3));
        assert_eq!(draft.assignment(root).next().unwrap().key, "n2");
        draft
            .write(root, prose(json!([{"key":"n2","markdown":"And back."}])), 2)
            .unwrap();
        assert_eq!(draft.book.sections[1].markdown, "One way.\n\nAnd back.");
        assert_eq!(draft.remaining_requests(), Some(2));
        assert!(draft.chapters.is_empty());
    }

    /// An unfinished premise remains ahead of the learner's preferred chapter.
    #[test]
    fn grouped_and_split_lessons_survive_continuation() {
        let plan = course();
        let saved = serde_json::to_value(split(&plan)).unwrap();
        let partial = serde_json::from_value(saved).unwrap();
        let root = plan.nodes[0].id.unwrap();
        let priority = plan.nodes[3].id;
        let grant = author(false);
        let connection = grant.connection_id;
        let mut draft = Draft::begin(
            &plan,
            1,
            Some(1),
            None,
            Some((0, Saved::Working(partial))),
            grant,
        )
        .unwrap();
        assert_eq!(draft.author.connection_id, connection);
        assert_eq!(draft.remaining_requests(), Some(3));
        assert!(draft.book.sections[3].markdown.is_empty());
        assert_eq!(
            draft.next(priority),
            Step::Write {
                chapter: root,
                section: plan.nodes[1].id.unwrap()
            }
        );
        draft
            .write(
                root,
                prose(json!([{"key":"n2","markdown":"No return.","evidence":"No B to A"}])),
                2,
            )
            .unwrap();
        let s = &draft.book.sections[1];
        assert_eq!(s.markdown, "One way.\n\nNo return.");
        assert_eq!(s.see_also, [root]);
        assert_eq!(s.evidence, "A to B\nNo B to A");
        assert!(s.sources.is_empty());
        assert_eq!(
            draft.next(priority),
            Step::Write {
                section: priority.unwrap(),
                chapter: priority.unwrap()
            }
        );
        assert_eq!(
            draft.next(None),
            Step::Write {
                section: plan.nodes[2].id.unwrap(),
                chapter: plan.nodes[2].id.unwrap()
            }
        );
    }

    /// Moving a partly written topic keeps its text, key and unfinished status,
    /// even when its former chapter was removed and a new one inserted.
    #[test]
    fn changed_outline_reuses_partial_text_by_identity() {
        let mut plan = course();
        let prior = split(&plan);
        let mut moved = plan.nodes.remove(1);
        moved.title = "One-way edges".into();
        plan.nodes.remove(0);
        plan.nodes.insert(1, moved);
        let mut draft = Draft::begin(
            &plan,
            2,
            Some(1),
            None,
            Some((0, Saved::Working(prior))),
            author(false),
        )
        .unwrap();
        assert_eq!(draft.next(None), Step::Outline);
        let s = &draft.book.sections[1];
        assert_eq!(s.key, "n2");
        assert_eq!(s.title, "One-way edges");
        assert!(s.incomplete_links && s.see_also.is_empty());
        assert!(draft.needs_text(s));
        design(&mut draft);
        let root = plan.nodes[0].id.unwrap();
        assert!(draft.needs_text(&draft.book.sections[1]));
        draft
            .write(
                root,
                prose(json!([{"key":"n3","markdown":"Adjacency."}])),
                2,
            )
            .unwrap();
        draft
            .write(
                root,
                prose(json!([{"key":"n2","markdown":"Continuation."}])),
                2,
            )
            .unwrap();
        assert_eq!(draft.book.sections[1].markdown, "One way.\n\nContinuation.");
    }

    /// A cancelled full rewrite resumes only the open assignments. Changing to
    /// gap filling cannot carry over replacement rights or unpublished changes.
    #[test]
    fn resume_full_rewrite() {
        let plan = course();
        let mut book = Manuscript::planned(&plan).unwrap();
        book.title = "Original".into();
        for s in &mut book.sections {
            s.markdown = "Old".into();
        }
        let mut grant = author(false);
        grant.rewrite = true;
        assert!(Draft::begin(&plan, 1, Some(1), None, None, grant.clone()).is_err());
        let start = |saved, grant| {
            Draft::begin(&plan, 1, Some(1), Some((1, book.clone())), saved, grant).unwrap()
        };
        let mut draft = start(None, grant.clone());
        let scope = draft.workload(true, false);
        assert!(matches!(scope.kind, WritingKind::Rewrite));
        assert_eq!(scope.sections, 4);
        design(&mut draft);
        let root = plan.nodes[0].id.unwrap();
        draft
            .write(root, prose(json!([{"key":"n1","markdown":"New"}])), 2)
            .unwrap();
        let checkpoint = serde_json::to_value(&draft).unwrap();
        let saved = serde_json::from_value(checkpoint).unwrap();
        let resumed = start(Some((1, saved)), grant);
        assert!(resumed.book.dialogue.is_some());
        assert_eq!(resumed.book.dialogue, draft.book.dialogue);
        let remaining = resumed.workload(true, true);
        assert!(matches!(remaining.kind, WritingKind::ResumeRewrite));
        assert_eq!(remaining.sections, 3);
        assert_eq!(resumed.book.sections[0].markdown, "New");
        let fill = start(Some((1, Saved::Working(resumed))), author(false));
        assert_eq!(fill.workload(true, true).sections, 0);
        assert_eq!(fill.book.sections[0].markdown, "Old");
    }

    /// Gap filling protects the published edition even if an author requests
    /// a broader assignment. Selective changes require an adaptation grant.
    #[test]
    fn preserve_discussion_provenance_and_paid_replacements() {
        let plan = course();
        let mut published = Manuscript::planned(&plan).unwrap();
        published.title = "Original".into();
        let source = Uuid::new_v4();
        published.sections[0].markdown = "Personal example".into();
        published.sections[0].sources.push(source);
        let root = plan.nodes[0].id.unwrap();
        for adapt in [false, true] {
            let mut draft = Draft::begin(
                &plan,
                1,
                Some(1),
                Some((1, published.clone())),
                None,
                author(adapt),
            )
            .unwrap();
            design(&mut draft);
            let result = draft.write(
                root,
                prose(json!([{"key":"n1","markdown":"Revised personal example"}])),
                2,
            );
            assert_eq!(result.is_ok(), adapt);
            let continued = Draft::begin(
                &plan,
                1,
                Some(1),
                Some((1, published.clone())),
                Some((1, Saved::Working(draft))),
                author(adapt),
            )
            .unwrap();
            assert_eq!(continued.book.title, "Original");
            assert_eq!(continued.book.sections[0].sources, [source]);
            assert_eq!(
                continued.book.sections[0].markdown,
                if adapt {
                    "Revised personal example"
                } else {
                    "Personal example"
                }
            );
            let mut head = published.clone();
            head.sections[0].markdown = "Newer edition".into();
            let after = Draft::begin(
                &plan,
                1,
                Some(1),
                Some((2, head)),
                Some((1, Saved::Working(continued))),
                author(adapt),
            )
            .unwrap();
            assert_eq!(after.book.sections[0].markdown, "Newer edition");
            assert_eq!(after.next(None), Step::Outline);
        }
    }

    /// A tool-free model receives the nearest material, while a tool model
    /// can request the exact section independently of the inline window.
    #[test]
    fn bounded_editor_context_keeps_the_outline() {
        let mut book = Manuscript::planned(&course()).unwrap();
        book.sections[0].markdown = "early".repeat(4000);
        book.sections[1].markdown = "雪".repeat(9000) + "The bridge.";
        book.sections[2].markdown = "nearby".into();
        let focus = Some(book.sections[2].id);
        let view = book.for_lesson(focus, false, |_| false);
        let sections = &view["sections"];
        assert_eq!(sections.as_array().unwrap().len(), 4);
        assert_eq!(sections[2]["markdown"], "nearby");
        assert_eq!(sections[1]["excerpt"], "ending");
        assert_eq!(
            sections[1]["markdown"].as_str().unwrap().chars().count(),
            7994
        );
        assert!(sections[0].get("markdown").is_none());
        assert!(
            sections[1]["markdown"]
                .as_str()
                .unwrap()
                .ends_with("The bridge.")
        );
        let with_tools = book.for_lesson(focus, true, |_| false);
        assert_eq!(with_tools["sections"][2]["markdown"], "nearby");
        assert_eq!(
            with_tools["sections"][1]["markdown"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            1194
        );
        assert!(
            book.for_lesson(None, true, |_| false)["sections"][2]
                .get("markdown")
                .is_none()
        );
        let preview = book.for_lesson(None, false, |_| false);
        assert_eq!(preview["sections"][0]["excerpt"], "opening");
        assert_eq!(preview["sections"][1]["excerpt"], "opening");
        assert_eq!(preview["sections"][2]["markdown"], "nearby");
        let selected = book.for_editor(|s| s.key == "n2");
        assert_eq!(
            selected["sections"][1]["markdown"],
            book.sections[1].markdown
        );
        assert!(selected["sections"][0].get("markdown").is_none());
    }
}
