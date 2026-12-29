//! A learner commissions an approved outline, independently of any conversation.
//! The working copy owns teaching decisions and prose. Temporal owns execution,
//! operator commands and waiting. Only a finished proposal can become an edition.
use super::{
    Error, Result,
    learning::{Impact, Plan},
    nonempty,
    textbook::{Body, Change, Edit, Manuscript, Proposal, Section},
    web::WebConnection,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use uuid::Uuid;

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
}

impl Author {
    /// A sample always goes to review, including a project's first commission.
    pub fn requires_review(&self, setting: Option<bool>, published: bool) -> bool {
        self.opening_only || setting.unwrap_or(published)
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

/// Teaching material and any unfinished assignments for one chapter.
#[derive(Deserialize, Serialize, JsonSchema)]
pub(crate) struct Chapter {
    /// How this chapter advances the reader's inquiry, including the reasoning,
    /// worked examples, sources and connections to other chapters.
    pub material: String,
    /// Adjacent short sections may share a lesson. A long section may span several.
    #[serde(default)]
    pub lessons: Vec<Lesson>,
}

/// A single independent writing budget within the approved chapter.
#[derive(Deserialize, Serialize, JsonSchema)]
pub(crate) struct Lesson {
    /// Only these book-local keys can receive prose in the next edit.
    pub keys: Vec<String>,
    /// The reader's question at this point and what to leave for later parts.
    pub focus: String,
    /// True only for a distinct additional passage that requires another call
    /// after the same key's first assignment. A repeated mention defaults to false.
    /// Consume this scheduling instruction at preparation. A later writer
    /// learns what to append from the saved manuscript and outstanding keys.
    #[serde(default, skip_serializing)]
    pub continuation: bool,
}

/// Sparse prose response using the same body and link format as editorial changes.
#[derive(Deserialize, JsonSchema)]
pub(crate) struct Prose {
    /// Explanations for this assignment, or the next passage of a split topic.
    pub changes: Vec<Body>,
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
    /// Prepared chapters still being written, indexed by their stable root.
    pub chapters: BTreeMap<Uuid, Chapter>,
    /// Parts carried from a previous outline that need a fresh assignment.
    /// Once a chapter is prepared its lessons own these continuations instead.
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
        if author.opening_only && (author.adapt || author.rewrite || published.is_some()) {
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
                {
                    // Reuse the exact working copy, including any paid replacements
                    // of published text. Only the new grant can authorize more calls.
                    prior.author = author;
                    return Ok(prior);
                }
                // Never supersede a stopped full manuscript with a sample.
                if author.opening_only {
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
            Some((_, Saved::Reviewed(_))) if author.opening_only => {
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
        // The exact-resume path above retains paid planning work. A fresh
        // commission starts with its own goal and audience, even when it is
        // based on an earlier edition. The published snapshot is untouched.
        book.dialogue = None;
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

    /// Keep all headings available for planning, but count and schedule only
    /// the first heading for an explicitly commissioned opening.
    pub fn writing_scope(&self) -> &[Section] {
        let sections = &self.book.sections;
        if self.author.opening_only {
            &sections[..sections.len().min(1)]
        } else {
            sections
        }
    }

    /// A pending continuation keeps its section open even when earlier parts are readable.
    pub fn needs_text(&self, s: &Section) -> bool {
        if self.author.opening_only && self.writing_scope().first().map(|h| h.id) != Some(s.id) {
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

    /// After design, use actual prepared lessons to estimate a continuation.
    /// Unprepared chapters still need one preparation plus roughly one lesson
    /// per open heading. A publication step does not invoke a model.
    pub fn remaining_requests(&self) -> Option<usize> {
        self.brief.as_ref()?;
        let mut count = 0;
        for root in self.book.sections.iter().filter(|s| s.level == 1) {
            if let Some(notes) = self.chapters.get(&root.id) {
                count += notes.lessons.len();
            } else {
                let gaps = self
                    .sections(root.id)
                    .iter()
                    .filter(|s| self.needs_text(s))
                    .count();
                if gaps != 0 {
                    count += 1 + gaps;
                }
            }
        }
        Some(count)
    }

    /// Priority changes writing order only. Follow earlier prerequisites first,
    /// then return to ordinary reading order once the requested chapter is ready.
    pub fn next(&self, priority: Option<Uuid>) -> Step {
        // Older in-flight books can already have a brief and prepared chapters.
        // Never schedule an extra planning pass over those assignments.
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
            .filter(|s| s.level == 1 && self.sections(s.id).iter().any(|s| self.needs_text(s)))
            .collect();
        if pending.is_empty() {
            return Step::Publish;
        }
        let mut index = pending
            .iter()
            .position(|s| Some(s.id) == priority)
            .unwrap_or(0);
        while let Some(earlier) = pending[..index].iter().position(|s| {
            brief
                .prerequisites
                .iter()
                .any(|p| p.chapter == pending[index].key && p.requires.contains(&s.key))
        }) {
            index = earlier;
        }
        let chapter = pending[index].id;
        if let Some(key) = self
            .chapters
            .get(&chapter)
            .and_then(|c| c.lessons.first())
            .and_then(|l| l.keys.first())
            && let Some(section) = self.sections(chapter).iter().find(|s| s.key == *key)
        {
            return Step::Write {
                chapter,
                section: section.id,
            };
        }
        Step::Prepare { chapter }
    }

    /// Apply optional grouping only within the assigned chapter. A missing
    /// grouping suggestion leaves a topic with its own writing budget.
    pub fn prepare(&mut self, chapter: Uuid, mut notes: Chapter) {
        let targets: Vec<_> = self
            .sections(chapter)
            .iter()
            .filter(|s| self.needs_text(s))
            .map(|s| (s.id, s.key.clone()))
            .collect();
        let mut assigned = HashSet::new();
        notes.lessons.retain_mut(|lesson| {
            lesson
                .keys
                .retain(|k| targets.iter().any(|(_, key)| key == k));
            if lesson.keys.is_empty() {
                return false;
            }
            // The planner may revisit an example while describing the chapter.
            // Keep the teaching point, but only an explicit split buys another
            // writing call for the same heading.
            lesson.keys.retain(|k| {
                assigned.insert(k.clone()) || (lesson.continuation && !self.author.opening_only)
            });
            if lesson.keys.is_empty() {
                notes.material.push('\n');
                notes.material.push_str(&lesson.focus);
                return false;
            }
            true
        });
        for (id, key) in targets {
            self.unfinished.remove(&id);
            if !assigned.contains(&key) {
                notes.lessons.push(Lesson {
                    keys: vec![key],
                    focus: String::new(),
                    continuation: false,
                });
            }
        }
        self.chapters.insert(chapter, notes);
    }

    /// Confine an edit to its assignment, preserving evidence and cross-links
    /// when a long topic receives an additional passage. No discussion is invented.
    pub fn write(&mut self, chapter: Uuid, mut prose: Prose, depth: i32) -> Result<()> {
        let brief = self.brief.as_mut().ok_or(Error::Conflict("book_changed"))?;
        let notes = self
            .chapters
            .get_mut(&chapter)
            .ok_or(Error::Conflict("book_changed"))?;
        let pending = notes
            .lessons
            .first_mut()
            .ok_or(Error::Conflict("book_changed"))?;
        if prose.changes.is_empty() {
            return Err(Error::Invalid("incomplete_book_edit"));
        }
        // A writer may volunteer changes to other chapters. Keep paid text
        // for the assignment, but never apply those unrequested replacements
        // or mark their lessons complete. An entirely misdirected edit fails.
        prose
            .changes
            .retain(|body| pending.keys.contains(&body.key));
        if prose.changes.is_empty() {
            return Err(Error::Invalid("unknown_section"));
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
            pending.keys.retain(|k| k != &body.key);
        }
        let edit = Edit::lesson(prose.changes, brief.reason.clone());
        if let Change::Revised(p) = Manuscript::edit(Some(&self.book), edit, &[], depth)? {
            self.book = p.manuscript;
        }
        if pending.keys.is_empty() {
            notes.lessons.remove(0);
        }
        if notes.lessons.is_empty() {
            self.chapters.remove(&chapter);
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

    /// Three chapters, with one subsection that can share its opening lesson.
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
        draft.prepare(
            root,
            serde_json::from_value(json!({"material":"An isolated station",
            "lessons":[{"keys":["n1","n2","n4"],"focus":"Model"},
                {"keys":["n2"],"focus":"Reverse a direction","continuation":true}]}))
            .unwrap(),
        );
        draft
            .write(
                root,
                prose(json!([
                    {"key":"n1","markdown":"A station."},
                    {"key":"n2","markdown":"One way.","evidence":"A to B","seeAlso":["n1"]},
                    {"key":"n4","markdown":"This chapter has not been assigned."}
                ])),
                2,
            )
            .unwrap();
        draft
    }

    /// Reuse the actual model transport shape for sparse section updates.
    fn prose(changes: Value) -> Prose {
        serde_json::from_value(json!({"changes":changes})).unwrap()
    }

    /// Repeating a topic in the teaching plan cannot by itself buy a second
    /// response. Keep the example available as context for the writer.
    #[test]
    fn repeated_assignments_share_one_writing_budget() {
        let plan = course();
        let mut draft = Draft::begin(&plan, 1, Some(1), None, None, author(false)).unwrap();
        design(&mut draft);
        let root = plan.nodes[0].id.unwrap();
        draft.prepare(
            root,
            serde_json::from_value(json!({
            "material":"Two routes",
            "lessons":[
                {"keys":["n1"],"focus":"Model the graph"},
                {"keys":["n2"],"focus":"Compare two routes"},
                {"keys":["n1"],"focus":"Trace a queue"},
                {"keys":["n2"],"focus":"Change a cost"}
            ]}))
            .unwrap(),
        );
        let chapter = &draft.chapters[&root];
        assert_eq!(chapter.lessons.len(), 2);
        assert_eq!(chapter.material, "Two routes\nTrace a queue\nChange a cost");
        assert_eq!(draft.remaining_requests(), Some(6));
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
        assert_eq!(draft.remaining_requests(), Some(5));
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
            Step::Prepare {
                chapter: priority.unwrap()
            }
        );
        assert_eq!(
            draft.next(None),
            Step::Prepare {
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
        draft.prepare(
            root,
            Chapter {
                material: "New case".into(),
                lessons: vec![],
            },
        );
        assert!(draft.unfinished.is_empty());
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
        draft.prepare(
            root,
            Chapter {
                material: "Map".into(),
                lessons: vec![],
            },
        );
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
            draft.prepare(
                root,
                Chapter {
                    material: "".into(),
                    lessons: vec![Lesson {
                        keys: vec!["n1".into()],
                        focus: "Replace".into(),
                        continuation: false,
                    }],
                },
            );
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
