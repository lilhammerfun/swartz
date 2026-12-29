//! Private book revisions. The editor uses stable keys shared with its knowledge map.
//! The application assigns enduring IDs, checks the outline and decides whether
//! a proposed revision requires the reader's consent before it can take effect.
use super::{
    Error, Result,
    conversation::visible_blocks,
    learning::{Impact, InstructionalDesign, Node, Plan},
    nonempty,
};
use pulldown_cmark::TagEnd;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// A quote selects a specific occurrence in rendered text, never a similar
/// passage from another version. The entire section is a valid selection.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Selection {
    /// Edition the learner was actually reading.
    pub version: i64,
    /// Stable section within that edition.
    pub section_id: Uuid,
    /// Selected visible text, as seen by the learner.
    pub quote: String,
    /// Zero-based occurrence among identical passages in this section.
    pub occurrence: i32,
    /// Anchor a whole-section question to its real heading, including planned sections.
    #[serde(default)]
    pub heading: bool,
    /// Visible UTF-16 positions for block selection, including nonadjacent paragraphs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_ranges: Option<Vec<super::conversation::SourceRange>>,
}

impl Selection {
    /// Locate the exact occurrence in a signed-off edition. Give a tutor only
    /// the selected blocks and their headings. Separate prefix and suffix so
    /// two occurrences in the same paragraph remain distinguishable.
    pub fn resolve<'a>(&self, book: &'a Manuscript) -> Result<(&'a Section, Value)> {
        let invalid = || Error::Invalid("invalid_passage");
        let mut path = Vec::new();
        let section = book
            .sections
            .iter()
            .find(|s| {
                path.truncate((s.level - 1) as usize);
                path.push(s.title.as_str());
                s.id == self.section_id
            })
            .ok_or_else(invalid)?;
        let mut context = json!({
            "book": book.title, "edition": self.version, "section": path,
            "key": section.key, "selected": self.quote,
        });
        if let Some(ranges) = &self.source_ranges {
            if self.heading {
                return Err(invalid());
            }
            super::conversation::validate_excerpt(&section.markdown, &self.quote, ranges)?;
            context["ranges"] = json!(ranges);
            return Ok((section, context));
        }
        if self.heading {
            if self.quote != section.title || self.occurrence != 0 {
                return Err(invalid());
            }
            return Ok((section, context));
        }
        let needle = self.quote.split_whitespace().collect::<Vec<_>>().join(" ");
        if needle.is_empty() || self.occurrence < 0 {
            return Err(invalid());
        }
        // Track UTF-8 byte positions in exactly the same normalized text that
        // the browser uses for the ordinal. Never search the raw Markdown.
        let mut blocks = Vec::new();
        let mut text = String::new();
        visible_blocks(&section.markdown, |kind, block| {
            if !text.is_empty() {
                text.push(' ');
            }
            let start = text.len();
            text.push_str(&block.split_whitespace().collect::<Vec<_>>().join(" "));
            blocks.push((kind, start..text.len()));
        });
        let (start, _) = text
            .match_indices(&needle)
            .nth(self.occurrence as usize)
            .ok_or_else(invalid)?;
        let end = start + needle.len();
        let first = blocks.partition_point(|(_, range)| range.end <= start);
        let last = blocks.partition_point(|(_, range)| range.start < end) - 1;
        context["before"] = json!(&text[blocks[first].1.start..start]);
        context["after"] = json!(&text[end..blocks[last].1.end]);
        if let Some((_, range)) = blocks[..first]
            .iter()
            .rev()
            .find(|(kind, _)| matches!(kind, TagEnd::Heading(_)))
        {
            context["heading"] = json!(&text[range.clone()]);
        }
        if blocks[first].0 == TagEnd::TableRow
            && let Some((_, range)) = blocks[..first]
                .iter()
                .rev()
                .find(|(kind, _)| *kind == TagEnd::TableHead)
        {
            context["columns"] = json!(&text[range.clone()]);
        }
        Ok((section, context))
    }
}

/// The effective project preferences. An absent pair follows the model of the
/// source exchange. A removed explicit connection must not switch providers.
#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    /// Require approval before publication. None only for legacy projects awaiting opt-in.
    pub review_textbook: Option<bool>,
    /// Minutes of inactivity before automatic editing. None inherits the account setting.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub textbook_idle_minutes: Option<i32>,
    /// Maximum number of levels, counting a chapter as one.
    pub outline_depth: i32,
    /// Owned model connection, if the reader configured an independent editor.
    pub author_connection: Option<Uuid>,
    /// Provider-native model identifier for that connection.
    pub author_model: Option<String>,
}

/// A standalone editorial brief prepared by the tutor. The host binds the book
/// and originating run, so the model cannot choose a different project or publish.
#[derive(Serialize, Deserialize, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct RevisionRequest {
    /// A recognizable location, concept or scope in the reader's textbook.
    pub target: String,
    /// Desired correction or improvement, including constraints on what to preserve.
    pub change: String,
    /// Only the facts, examples or references needed to resolve conversational shorthand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    /// Local teaching intent when a requested explanation needs a different approach.
    /// The brief does not amend the approved plan or authorize changes elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<InstructionalDesign>,
}

/// All completed sources included when the reader chose to generate a textbook.
#[derive(Serialize, Deserialize)]
pub(crate) struct Generation {
    /// Completed exchanges in chronological order, including follow-ups.
    pub runs: Vec<Uuid>,
}

/// A change in what the reader can explain or attempt. These are teaching
/// intentions, never a record of the learner's activity or the model's reasoning.
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TeachingMove {
    /// A question or plausible expectation the reader can have at this point.
    pub question: String,
    /// An invitation, comparison or demonstration that helps the reader explore it.
    pub guidance: String,
    /// What the reader can now see that makes the next question possible.
    pub discovery: String,
}

/// The author's teaching outline for the book, independent of the knowledge
/// map. The stored dialogue field also supports editions from before the
/// reader's progression was planned separately.
#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TeachingOutline {
    /// Why the subject matters to someone pursuing the learning goal.
    pub motivation: String,
    /// The puzzle a reader can appreciate before meeting the running example.
    pub reader_question: String,
    /// A concrete draft of the author's invitation into the subject.
    pub author_approach: String,
    /// Ordered changes in understanding. Older editorial notes lack this
    /// sequence. New planners supply it alongside the opening.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[schemars(required)]
    pub progression: Vec<TeachingMove>,
    /// Why a particular example helps answer the reader's question, if used.
    #[serde(default)]
    pub example_purpose: String,
    /// What the reader can watch for or try and how it bears on the inquiry.
    pub reader_attention: String,
    /// What remains unresolved at a transition and where the book picks it up.
    /// Empty if the explanation is self-contained.
    #[serde(default)]
    pub open_question: String,
}

/// An edition owns the title and reading order, including planned, empty sections.
/// Its description comes from the goal revision pinned at publication.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Manuscript {
    /// Display title in the reader's language.
    pub title: String,
    /// Provisional internal map of terms, prerequisites, contrast and section
    /// responsibilities. This free-form document helps maintain a coherent
    /// explanation but cannot enforce consistency across renames like a graph.
    pub guide: String,
    /// Shared with preparation, writing and later editors. Older editions
    /// and books seeded from a plan may not yet have a dialogue design.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dialogue: Option<TeachingOutline>,
    /// Preorder. Section numbers are derived for display only.
    pub sections: Vec<Section>,
}

/// A heading can carry its own introduction even when it has children.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Section {
    /// The same identity tracks reading, learning progress and discussions across moves.
    pub id: Uuid,
    /// Book-local shorthand used by the editorial map. Renumbering it on each
    /// read would silently redirect later corrections after a chapter move.
    pub(crate) key: String,
    /// One for a chapter. Each additional level requires a preceding parent.
    pub level: i32,
    /// The heading alone, without a display number.
    pub title: String,
    /// Full Markdown, empty for a reserved place in the outline.
    pub markdown: String,
    /// Verifiable reasoning, experiments or references distinct from chat provenance.
    pub evidence: String,
    /// Section links within this edition. A move does not break them.
    pub see_also: Vec<Uuid>,
    /// Report unresolved optional cross-references without losing the explanation.
    pub incomplete_links: bool,
    /// Originating exchanges. Resolve titles and destinations against live membership.
    pub sources: Vec<Uuid>,
}

/// One cumulative proposal. The job pins its published base, zero for an unpublished book.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Proposal {
    /// UTC start of this preview's review, retained across deferrals. Earlier
    /// drafts and directly published manuscripts have no observed review time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed_at: Option<chrono::DateTime<chrono::Utc>>,
    /// Approved goal at the start of first-edition editing. None means no goal existed.
    #[serde(default)]
    pub goal_version: Option<i64>,
    /// Approved outline at the start of first-edition editing. None means no outline existed.
    #[serde(default)]
    pub plan_version: Option<i64>,
    /// Initial objective for an answer-driven book. Never used to revise an existing goal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_goal: Option<String>,
    /// A first plan awaits the same decision as its manuscript. Its nodes share
    /// section IDs so later draft edits can retain the teaching design by identity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_plan: Option<Plan>,
    /// The version component for this exact proposal, based on the changed fields.
    #[serde(default)]
    pub bump: Impact,
    /// Candidate manuscript that the user can inspect before approval.
    pub manuscript: Manuscript,
    /// Editorial motive, preserved in revision history.
    pub reason: String,
    /// How material moves and which context could be lost.
    pub impact: String,
}

/// One editor response. Omit unmodified bodies so small corrections remain small.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Edit {
    /// State what the reader will learn only on first publication without an existing goal.
    #[serde(default)]
    initial_goal: Option<String>,
    /// Choose whether a revision would add value.
    pub action: Action,
    /// Explain the revision for version history or why no edit is needed.
    /// Missing unchanged reasons are logged without blocking completion.
    #[serde(default)]
    pub reason: String,
    /// Migration of explanations and possible loss of context for a restructure.
    #[serde(default)]
    impact: String,
    /// Supply for a new book or a changed title.
    #[serde(default)]
    title: String,
    /// Replacement internal organization notes, if changed.
    #[serde(default)]
    guide: String,
    /// New book-wide inquiry for an initial edition or a change of teaching
    /// approach. Sparse edits without a replacement retain the current one.
    #[serde(default)]
    pub dialogue: Option<TeachingOutline>,
    /// Complete preorder, or empty if the existing outline stays identical.
    #[serde(default)]
    pub outline: Vec<Heading>,
    /// Only sections whose text, evidence or links need to change.
    #[serde(default)]
    changes: Vec<Body>,
    /// One-based plan positions relevant to this exchange, even if the book needs no edit.
    #[serde(default)]
    pub topics: Vec<usize>,
}

/// The agent can decline a redundant edit but cannot decide whether to publish it.
#[derive(Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Unchanged,
    Revise,
}

/// A complete heading in a proposed reading order.
#[derive(Serialize, Deserialize, JsonSchema)]
pub(crate) struct Heading {
    /// Existing key or a new, unique key for a genuinely new subject.
    key: String,
    /// Chapters start at 1.
    level: i32,
    /// Unnumbered title.
    title: String,
}

/// A complete replacement for one section's contents.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Body {
    /// Key from the proposed or current outline.
    pub key: String,
    /// Standalone explanation in Markdown.
    pub markdown: String,
    /// Supporting derivation, experiment, or verified citation.
    #[serde(default)]
    pub evidence: String,
    /// Other sections to read, by key.
    #[serde(default)]
    pub see_also: Vec<String>,
}

impl Edit {
    /// A writing assignment may only supply section bodies. The approved outline,
    /// edition metadata and learner observations have independent owners.
    pub(crate) fn lesson(changes: Vec<Body>, reason: String) -> Self {
        Self {
            action: Action::Revise,
            changes,
            reason,
            initial_goal: None,
            impact: String::new(),
            title: String::new(),
            guide: String::new(),
            dialogue: None,
            outline: vec![],
            topics: vec![],
        }
    }
}

/// Editing produces a candidate independently of the project's publication policy.
/// An unchanged exchange can still be a useful reference for an existing plan item.
pub(crate) enum Change {
    Unchanged,
    Revised(Box<Proposal>),
}

impl Manuscript {
    /// Place existing prose under its planned heading. New topics start without a body.
    pub fn follow_plan(&mut self, plan: &Plan) -> Result<()> {
        let mut existing: HashMap<_, _> = self.sections.drain(..).map(|s| (s.id, s)).collect();
        for (index, node) in plan.nodes.iter().enumerate() {
            let id = node.id.ok_or(Error::Invalid("invalid_node_identity"))?;
            let mut section = existing.remove(&id).unwrap_or_else(|| Section {
                id,
                key: if self.title.is_empty() {
                    format!("n{}", index + 1)
                } else {
                    id.to_string()
                },
                level: 1,
                title: String::new(),
                markdown: String::new(),
                evidence: String::new(),
                see_also: vec![],
                incomplete_links: false,
                sources: vec![],
            });
            section.level = i32::try_from(node.depth + 1)
                .map_err(|_| Error::Invalid("invalid_outline_depth"))?;
            section.title.clone_from(&node.title);
            self.sections.push(section);
        }
        for s in &mut self.sections {
            let count = s.see_also.len();
            s.see_also.retain(|id| !existing.contains_key(id));
            s.incomplete_links |= count != s.see_also.len();
        }
        Ok(())
    }

    /// Rebuild the reading order without overwriting the plan's teaching decisions.
    /// A moved subject keeps its approved design. A new heading has no approved design yet.
    pub fn plan(&self, previous: Option<&Plan>) -> Plan {
        let notes: HashMap<_, _> = previous
            .into_iter()
            .flat_map(|p| &p.nodes)
            .filter_map(|node| Some((node.id?, node)))
            .collect();
        Plan {
            overview: previous.map(|p| p.overview.clone()).unwrap_or_default(),
            nodes: self
                .sections
                .iter()
                .map(|s| {
                    let prior = notes.get(&s.id);
                    Node {
                        id: Some(s.id),
                        depth: (s.level - 1) as usize,
                        title: s.title.clone(),
                        markdown: prior.map(|n| n.markdown.clone()).unwrap_or_default(),
                        design: prior.and_then(|n| n.design.clone()),
                    }
                })
                .collect(),
        }
    }

    /// Seed the author's section keys from the supplied plan before requesting any prose.
    pub fn planned(plan: &Plan) -> Result<Self> {
        let mut book = Self {
            title: String::new(),
            guide: String::new(),
            dialogue: None,
            sections: vec![],
        };
        book.follow_plan(plan)?;
        Ok(book)
    }

    /// Use the Markdown parser to exclude links, code samples and prose that
    /// mentions a URL without actually embedding an illustration.
    pub fn image_urls(&self) -> HashSet<String> {
        use pulldown_cmark::{Event, Parser, Tag};
        self.sections
            .iter()
            .flat_map(|section| Parser::new(&section.markdown))
            .filter_map(|event| match event {
                Event::Start(Tag::Image { dest_url, .. }) => Some(dest_url.into_string()),
                _ => None,
            })
            .collect()
    }

    /// Character budget for unsolicited context in a tool-free request.
    /// Explicitly selected passages are supplied in full for faithful edits.
    const INLINE_CHARS: usize = 8_000;

    /// A larger book requires the text-only commissioning editor to choose
    /// passages before a writer can see the complete source for a revision.
    pub fn needs_selection(&self) -> bool {
        self.sections
            .iter()
            .flat_map(|s| s.markdown.chars().chain(s.evidence.chars()))
            .nth(Self::INLINE_CHARS)
            .is_some()
    }

    /// All authors receive the same stable outline. Supply complete text and
    /// evidence only for sections requested by the caller.
    pub fn for_editor(&self, include: impl Fn(&Section) -> bool) -> Value {
        let keys: HashMap<_, _> = self.sections.iter().map(|s| (s.id, &s.key)).collect();
        let sections: Vec<_> = self
            .sections
            .iter()
            .map(|s| {
                let mut heading = json!({
                    "key":s.key,"level":s.level,"title":s.title,"hasText":!s.markdown.is_empty(),
                    "seeAlso":s.see_also.iter().filter_map(|id|keys.get(id)).collect::<Vec<_>>(),
                    "incompleteLinks":s.incomplete_links
                });
                if include(s) {
                    heading["markdown"] = json!(s.markdown);
                    heading["evidence"] = json!(s.evidence);
                }
                heading
            })
            .collect();
        json!({"title":self.title,"sections":sections})
    }

    /// Supply continuity for one lesson without replaying the entire book.
    /// Tool models get the last part of a nearby explanation and can fetch the
    /// rest. Text-only models also get neighboring text and supporting evidence.
    /// The writer replaces a selected passage in full, so it must receive
    /// that source and its evidence outside the neighboring character budget.
    /// These limits are Unicode characters, independent of token billing.
    pub fn for_lesson(
        &self,
        focus: Option<Uuid>,
        tools: bool,
        replacing: impl Fn(&Section) -> bool,
    ) -> Value {
        let mut view = self.for_editor(replacing);
        if tools && focus.is_none() {
            return view;
        }
        let pivot = self
            .sections
            .iter()
            .position(|s| Some(s.id) == focus)
            .unwrap_or(0);
        let mut nearest: Vec<_> = (0..self.sections.len()).collect();
        nearest.sort_by_key(|i| i.abs_diff(pivot));
        let mut left = if tools { 1_200 } else { Self::INLINE_CHARS };
        // With no active lesson, distribute openings across the course so the
        // editor can find a late topic even when the first chapter is long.
        let preview = focus.is_none() && self.needs_selection();
        let share = if preview {
            left / self
                .sections
                .iter()
                .filter(|s| !s.markdown.is_empty())
                .count()
                .max(1)
        } else {
            left
        };
        for i in nearest {
            if left == 0 {
                break;
            }
            let s = &self.sections[i];
            let heading = &mut view["sections"][i];
            if heading.get("markdown").is_some() {
                continue;
            }
            for (field, value) in [("markdown", &s.markdown), ("evidence", &s.evidence)] {
                if value.is_empty() || left == 0 || ((tools || preview) && field == "evidence") {
                    continue;
                }
                // A continuation must see the point where the last passage
                // ended. For later sections an opening gives better context.
                let skip = if !preview && i <= pivot && field == "markdown" {
                    value.chars().count().saturating_sub(left)
                } else {
                    0
                };
                let part: String = value.chars().skip(skip).take(left.min(share)).collect();
                left -= part.chars().count();
                if part.len() < value.len() {
                    heading["excerpt"] = json!(if skip > 0 { "ending" } else { "opening" });
                }
                heading[field] = json!(part);
            }
        }
        view
    }

    /// A reader sees no private editorial notes. Source destinations are resolved
    /// independently so a moved or deleted discussion cannot leak via a snapshot.
    pub fn for_reader(&self) -> Value {
        json!({"title":self.title,"sections":self.sections})
    }

    /// Check hierarchy, depth and link integrity for proposed and restored versions.
    pub fn validate(&self, depth: i32) -> Result<()> {
        nonempty(&self.title)?;
        if self.sections.is_empty() {
            return Err(Error::Invalid("empty_outline"));
        }
        let mut level = 0;
        let ids: HashSet<_> = self.sections.iter().map(|s| s.id).collect();
        for s in &self.sections {
            nonempty(&s.title)?;
            if s.level < 1 || s.level > depth || s.level > level + 1 {
                return Err(Error::Invalid("invalid_outline_depth"));
            }
            if s.see_also.iter().any(|id| *id == s.id || !ids.contains(id)) {
                return Err(Error::Invalid("invalid_section_link"));
            }
            level = s.level;
        }
        Ok(())
    }

    /// A correction that restores published content must not leave a review for
    /// source IDs alone. Changes to the private guide or teaching dialogue
    /// alone do not warrant publication.
    pub fn same_content(&self, other: &Self) -> bool {
        self.title == other.title
            && self.sections.len() == other.sections.len()
            && self.sections.iter().zip(&other.sections).all(|(a, b)| {
                a.id == b.id
                    && a.level == b.level
                    && a.title == b.title
                    && a.markdown == b.markdown
                    && a.evidence == b.evidence
                    && a.see_also == b.see_also
                    && a.incomplete_links == b.incomplete_links
            })
    }

    /// Apply a sparse body edit to the exact snapshot the editor saw. Persisted
    /// identifiers and exchange provenance are never chosen by the model.
    pub fn edit(
        previous: Option<&Self>,
        edit: Edit,
        sources: &[Uuid],
        depth: i32,
    ) -> Result<Change> {
        let first = previous.is_none_or(|book| book.title.is_empty());
        if edit.action == Action::Unchanged {
            // A casual first exchange need not create an empty edition.
            return Ok(Change::Unchanged);
        }
        let mut book = previous.cloned().unwrap_or_else(|| Self {
            title: String::new(),
            guide: String::new(),
            dialogue: None,
            sections: vec![],
        });
        if !edit.title.trim().is_empty() {
            book.title = edit.title;
        }
        if !edit.guide.trim().is_empty() {
            book.guide = edit.guide;
        }
        if edit.dialogue.is_some() {
            book.dialogue = edit.dialogue;
        }
        let mut keys: HashMap<_, _> = book
            .sections
            .iter()
            .map(|s| (s.key.clone(), s.id))
            .collect();
        // A first edition can insert missing lessons into the saved plan.
        // A partial outline must not delete planned chapters before publication.
        if !edit.outline.is_empty()
            && (!first
                || keys
                    .keys()
                    .all(|key| edit.outline.iter().any(|h| &h.key == key)))
        {
            let mut existing: HashMap<_, _> = book.sections.drain(..).map(|s| (s.id, s)).collect();
            let mut seen = HashSet::new();
            for h in edit.outline {
                nonempty(&h.key)?;
                if !seen.insert(h.key.clone()) {
                    return Err(Error::Invalid("duplicate_section"));
                }
                let id = *keys.entry(h.key.clone()).or_insert_with(Uuid::new_v4);
                let mut section = existing.remove(&id).unwrap_or_else(|| Section {
                    id,
                    key: h.key,
                    level: h.level,
                    title: String::new(),
                    markdown: String::new(),
                    evidence: String::new(),
                    sources: vec![],
                    see_also: vec![],
                    incomplete_links: false,
                });
                section.level = h.level;
                section.title = h.title;
                book.sections.push(section);
            }
        }
        let live: HashSet<_> = book.sections.iter().map(|s| s.id).collect();
        let mut changed = HashSet::new();
        for change in edit.changes {
            let id = keys
                .get(&change.key)
                .ok_or(Error::Invalid("unknown_section"))?;
            if !changed.insert(*id) {
                return Err(Error::Invalid("duplicate_section"));
            }
            let section = book
                .sections
                .iter_mut()
                .find(|s| s.id == *id)
                .ok_or(Error::Invalid("unknown_section"))?;
            let mut links = Vec::new();
            let mut missing = false;
            for key in change.see_also {
                if let Some(target) = keys.get(&key).filter(|target| live.contains(*target)) {
                    if target != id && !links.contains(target) {
                        links.push(*target)
                    }
                } else {
                    missing = true;
                }
            }
            if section.markdown != change.markdown
                || section.evidence != change.evidence
                || section.see_also != links
                || section.incomplete_links != missing
            {
                section.markdown = change.markdown;
                section.evidence = change.evidence;
                section.see_also = links;
                section.incomplete_links = missing;
                for &source in sources {
                    if !section.sources.contains(&source) {
                        section.sources.push(source);
                    }
                }
            }
        }
        for section in &mut book.sections {
            let count = section.see_also.len();
            section.see_also.retain(|id| live.contains(id));
            section.incomplete_links |= count != section.see_also.len();
        }
        book.validate(depth)?;
        if first && book.sections.iter().all(|s| s.markdown.trim().is_empty()) {
            return Err(Error::Invalid("missing_opening"));
        }
        if previous.is_some_and(|p| p.same_content(&book)) {
            return Ok(Change::Unchanged);
        }
        nonempty(&edit.reason).map_err(|_| Error::Invalid("invalid_book_edit"))?;
        let plan_changed = previous.is_some_and(|p| p.plan(None) != book.plan(None));
        let proposal = Proposal {
            proposed_at: None,
            goal_version: None,
            plan_version: None,
            initial_goal: if first { edit.initial_goal } else { None },
            initial_plan: None,
            bump: Impact::of(false, plan_changed),
            manuscript: book,
            reason: edit.reason,
            impact: edit.impact,
        };
        Ok(Change::Revised(Box::new(proposal)))
    }
}

#[cfg(test)]
mod tests {
    //! Exercise local classification, structural consent and anchoring separately
    //! from a provider's choice of prose.
    use super::*;

    /// Use the editor's normal sparse input so identities are assigned by the book.
    fn apply(previous: Option<&Manuscript>, edit: Value) -> Change {
        Manuscript::edit(
            previous,
            serde_json::from_value(edit).unwrap(),
            &[Uuid::new_v4()],
            3,
        )
        .unwrap()
    }

    /// A single chapter can contain several groups that define the main reading order.
    fn opening() -> Manuscript {
        let Change::Revised(p) = apply(
            None,
            json!({
                "action":"revise","title":"References","reason":"Start",
                "outline":[{"key":"root","level":1,"title":"Borrowing"},{"key":"rules","level":2,"title":"Access"},
                           {"key":"scope","level":2,"title":"Duration"}],
                "changes":[{"key":"root","markdown":"Borrow without transferring ownership.","seeAlso":["rules"]}]
            }),
        ) else {
            panic!("The initial draft must be readable")
        };
        p.manuscript
    }

    /// A missing prerequisite can be inserted before the first publication.
    #[test]
    fn extend_planned_outline() {
        let mut planned = opening();
        planned.title.clear();
        let Change::Revised(draft) = apply(
            Some(&planned),
            json!({
              "action":"revise","title":"References","reason":"Explain aliasing first",
              "outline":[{"key":"root","level":1,"title":"Borrowing"},{"key":"alias","level":2,"title":"Aliasing"},
                         {"key":"rules","level":2,"title":"Access"},{"key":"scope","level":2,"title":"Duration"}],
              "changes":[{"key":"alias","markdown":"Two references can denote one value."}]
            }),
        ) else {
            panic!("Expected a new planned section")
        };
        assert_eq!(draft.manuscript.sections[2].id, planned.sections[1].id);
        assert_eq!(draft.manuscript.sections[1].title, "Aliasing");
    }

    /// Resolve the second occurrence in the exact block, preserving a table
    /// header but excluding unrelated rows, paragraphs and link destinations.
    #[test]
    fn selected_blocks_follow_the_rendered_occurrence() {
        let mut book = opening();
        book.sections[1].markdown = "对象不在这里。\n\n[![对象](https://example.org/diagram.png)](https://example.org)\n\n## 维修\n\n这个**对象**属于[设备](https://example.org)。\n\n|状态|含义|\n|---|---|\n|A|待修|\n|B|已修|\n\n其他内容。".into();
        let mut selection = Selection {
            source_ranges: None,
            version: 2,
            section_id: book.sections[1].id,
            quote: "对象".into(),
            occurrence: 1,
            heading: false,
        };
        let (_, excerpt) = selection.resolve(&book).unwrap();
        assert_eq!(excerpt["section"], json!(["Borrowing", "Access"]));
        assert_eq!(excerpt["heading"], "维修");
        assert_eq!(excerpt["before"], "这个");
        assert_eq!(excerpt["after"], "属于设备。");
        assert!(!excerpt.to_string().contains("example.org"));
        selection.occurrence = 2;
        assert!(selection.resolve(&book).is_err());
        selection.quote = "已修".into();
        selection.occurrence = 0;
        let (_, row) = selection.resolve(&book).unwrap();
        assert_eq!(row["columns"], "状态 含义");
        assert_eq!(row["before"], "B ");
        assert!(!row.to_string().contains("待修"));
        selection.quote = "设备。\n状态\t含义".into();
        let (_, across) = selection.resolve(&book).unwrap();
        assert_eq!(across["before"], "这个对象属于");
        assert_eq!(across["after"], "");
    }

    /// A summary is required only when the editor actually changes the book.
    #[test]
    fn missing_revision_summary_is_an_incomplete_edit() {
        let book = opening();
        let edit = serde_json::from_value(json!({
            "action":"revise", "changes":[{"key":"rules","markdown":"Borrow by reference."}]
        }))
        .unwrap();
        assert!(matches!(
            Manuscript::edit(Some(&book), edit, &[Uuid::new_v4()], 3),
            Err(Error::Invalid("invalid_book_edit"))
        ));
        assert!(matches!(
            apply(Some(&book), json!({"action":"unchanged"})),
            Change::Unchanged
        ));
    }

    /// Adding a subsection or moving a group changes the plan regardless of publication mode.
    #[test]
    fn primary_order_inside_one_chapter() {
        let original = opening();
        let mut rearranged = json!({
            "action":"revise","reason":"Split access rules",
            "outline":[{"key":"root","level":1,"title":"Borrowing"},{"key":"rules","level":2,"title":"Shared access"},
                       {"key":"exclusive","level":2,"title":"Exclusive access"},{"key":"scope","level":2,"title":"Duration"}]
        });
        let Change::Revised(split) = apply(Some(&original), rearranged.clone()) else {
            panic!("A subdivision changes the outline")
        };
        assert_eq!(split.bump, Impact::Minor);
        assert_eq!(split.manuscript.sections[1].id, original.sections[1].id);
        assert_eq!(
            split.manuscript.sections[0].see_also,
            vec![original.sections[1].id]
        );
        rearranged["outline"].as_array_mut().unwrap().swap(1, 3);
        assert!(matches!(
            apply(Some(&original), rearranged),
            Change::Revised(_)
        ));
    }

    /// Missing optional links are visible but never discard the prose. A model
    /// cannot remove the explanation under the label of a local edit.
    #[test]
    fn partial_reference_and_body_loss() {
        let original = opening();
        let Change::Revised(p) = apply(
            Some(&original),
            json!({"action":"revise","reason":"Add a contrast",
            "changes":[{"key":"rules","markdown":"Only overlapping locations conflict.","seeAlso":["unknown","scope"]}]}),
        ) else {
            panic!("A missing link must not erase a useful correction")
        };
        assert_eq!(p.bump, Impact::Patch);
        let rules = &p.manuscript.sections[1];
        assert!(rules.incomplete_links);
        assert_eq!(rules.see_also, vec![original.sections[2].id]);
        assert_eq!(rules.markdown, "Only overlapping locations conflict.");
        assert!(matches!(
            apply(
                Some(&p.manuscript),
                json!({"action":"revise","reason":"Remove rules",
            "changes":[{"key":"rules","markdown":""}]})
            ),
            Change::Revised(_)
        ));
    }
}
