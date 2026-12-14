//! Private book revisions. The editor uses stable keys shared with its knowledge map.
//! The application assigns enduring IDs, checks the outline and decides whether
//! a proposed revision requires the reader's consent before it can take effect.
use super::{Error, Result, nonempty};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// The effective project preferences. An absent pair follows the model of the
/// source exchange. A removed explicit connection must not switch providers.
#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    /// Maximum number of levels, counting a chapter as one.
    pub outline_depth: i32,
    /// Owned model connection, if the reader configured an independent editor.
    pub author_connection: Option<Uuid>,
    /// Provider-native model identifier for that connection.
    pub author_model: Option<String>,
}

/// A version includes the entire reading order, including planned, empty sections.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Manuscript {
    /// Display title in the reader's language.
    pub title: String,
    /// The organizing principle whose replacement requires approval.
    pub principle: String,
    /// Provisional internal map of terms, prerequisites, contrast and section
    /// responsibilities. This free-form document helps maintain a coherent
    /// explanation but cannot enforce consistency across renames like a graph.
    pub guide: String,
    /// Preorder. Section numbers are derived for display only.
    pub sections: Vec<Section>,
}

/// A heading can carry its own introduction even when it has children.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Section {
    /// Stable across moves and renames, independent of plan node IDs.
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

/// A proposed switch of reading paths. The exact version is kept for the decision.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Proposal {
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
    /// Use restructure if the organizing principle or primary reading path changes.
    pub action: Action,
    /// Explain the learner's need and how this change helps.
    #[serde(default)]
    pub reason: String,
    /// Migration of explanations and possible loss of context for a restructure.
    #[serde(default)]
    impact: String,
    /// Supply for a new book or a changed title.
    #[serde(default)]
    title: String,
    /// Supply for a new book or a changed organizing principle only.
    #[serde(default)]
    principle: String,
    /// Replacement internal organization notes, if changed.
    #[serde(default)]
    guide: String,
    /// Complete preorder, or empty if the existing outline stays identical.
    #[serde(default)]
    outline: Vec<Heading>,
    /// Only sections whose text, evidence or links need to change.
    #[serde(default)]
    changes: Vec<Body>,
    /// One-based plan positions relevant to this exchange, even if the book needs no edit.
    #[serde(default)]
    pub topics: Vec<usize>,
}

/// The agent can decline a redundant edit or explicitly request structural approval.
#[derive(Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Unchanged,
    Revise,
    Restructure,
}

/// A complete heading in a proposed reading order.
#[derive(Deserialize, JsonSchema)]
struct Heading {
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
struct Body {
    /// Key from the proposed or current outline.
    key: String,
    /// Standalone explanation in Markdown.
    markdown: String,
    /// Supporting derivation, experiment, or verified citation.
    #[serde(default)]
    evidence: String,
    /// Other sections to read, by key.
    #[serde(default)]
    see_also: Vec<String>,
}

/// A local edit can be committed immediately. An unchanged exchange can still
/// be a useful reference for an existing plan item.
pub(crate) enum Change {
    Unchanged,
    Local(Proposal),
    Review(Proposal),
}

impl Manuscript {
    /// Always give the editor the private map and complete reading order. Models
    /// without tool access also need the bodies in their original request.
    pub fn for_editor(&self, inline_text: bool) -> Value {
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
                if inline_text {
                    heading["markdown"] = json!(s.markdown);
                    heading["evidence"] = json!(s.evidence);
                }
                heading
            })
            .collect();
        json!({"title":self.title,"principle":self.principle,"guide":self.guide,"sections":sections})
    }

    /// A reader sees no private editorial notes. Source destinations are resolved
    /// independently so a moved or deleted discussion cannot leak via a snapshot.
    pub fn for_reader(&self) -> Value {
        json!({"title":self.title,"principle":self.principle,"sections":self.sections})
    }

    /// Check hierarchy, depth and link integrity for proposed and restored versions.
    pub fn validate(&self, depth: i32) -> Result<()> {
        nonempty(&self.title)?;
        nonempty(&self.principle)?;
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

    /// Follow a single enclosing part down to the primary grouping. New local
    /// subdivisions may fit between existing sections. A different chapter
    /// spine or a move that disrupts that grouping needs explicit review.
    fn changes_path(&self, next: &Self) -> bool {
        let mut level = 1;
        let mut parent = None;
        loop {
            let group = |book: &Self| {
                book.sections
                    .iter()
                    .skip_while(|s| parent.is_some_and(|id| s.id != id))
                    .skip(usize::from(parent.is_some()))
                    .take_while(|s| s.level >= level)
                    .filter(|s| s.level == level)
                    .map(|s| s.id)
                    .collect::<Vec<_>>()
            };
            let previous = group(self);
            let incoming = group(next);
            if level == 1 && previous != incoming {
                return true;
            }
            // A subsequence check keeps the relative order of the old siblings.
            let mut order = incoming.iter();
            if !previous.iter().all(|id| order.any(|other| id == other)) {
                return true;
            }
            let [only] = previous.as_slice() else {
                return false;
            };
            parent = Some(*only);
            level += 1
        }
    }

    /// Apply a sparse body edit to the exact snapshot the editor saw. Persisted
    /// identifiers and exchange provenance are never chosen by the model.
    pub fn edit(previous: Option<&Self>, edit: Edit, source: Uuid, depth: i32) -> Result<Change> {
        if edit.action == Action::Unchanged {
            return previous
                .map(|_| Change::Unchanged)
                .ok_or(Error::Invalid("missing_opening"));
        }
        let mut book = previous.cloned().unwrap_or_else(|| Self {
            title: String::new(),
            principle: String::new(),
            guide: String::new(),
            sections: vec![],
        });
        if !edit.title.trim().is_empty() {
            book.title = edit.title;
        }
        if !edit.principle.trim().is_empty() {
            book.principle = edit.principle;
        }
        if !edit.guide.trim().is_empty() {
            book.guide = edit.guide;
        }
        let mut keys: HashMap<_, _> = book
            .sections
            .iter()
            .map(|s| (s.key.clone(), s.id))
            .collect();
        if !edit.outline.is_empty() {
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
                if !section.sources.contains(&source) {
                    section.sources.push(source);
                }
            }
        }
        for section in &mut book.sections {
            let count = section.see_also.len();
            section.see_also.retain(|id| live.contains(id));
            section.incomplete_links |= count != section.see_also.len();
        }
        book.validate(depth)?;
        if previous.is_none() && book.sections.iter().all(|s| s.markdown.trim().is_empty()) {
            return Err(Error::Invalid("missing_opening"));
        }
        if previous.is_some_and(|p| {
            p.sections == book.sections && p.title == book.title && p.principle == book.principle
        }) {
            return Ok(Change::Unchanged);
        }
        // A model cannot label a replacement of the chapter spine or loss of an
        // existing explanation as a local correction to bypass the reader's decision.
        let review = previous.is_some_and(|p| {
            edit.action == Action::Restructure
                || p.principle != book.principle
                || p.changes_path(&book)
                || p.sections.iter().any(|old| {
                    !old.markdown.trim().is_empty()
                        && !book
                            .sections
                            .iter()
                            .any(|s| s.id == old.id && !s.markdown.trim().is_empty())
                })
        });
        nonempty(&edit.reason)?;
        let proposal = Proposal {
            manuscript: book,
            reason: edit.reason,
            impact: edit.impact,
        };
        Ok(if review {
            Change::Review(proposal)
        } else {
            Change::Local(proposal)
        })
    }

    /// Reverse just the selected edit. Preserve later edits to other sections,
    /// refusing to replace a newer body or a concurrently reorganized outline.
    pub fn undo(before: &Self, after: &Self, current: &Self, depth: i32) -> Result<Self> {
        let mut result = current.clone();
        let conflict = || Error::Conflict("overlapping_revision");
        for (old, new, value) in [
            (&before.title, &after.title, &mut result.title),
            (&before.principle, &after.principle, &mut result.principle),
        ] {
            if old != new {
                if new != value {
                    return Err(conflict());
                }
                *value = old.clone();
            }
        }
        if after.guide == current.guide {
            result.guide = before.guide.clone();
        }
        let order = |book: &Self| {
            book.sections
                .iter()
                .map(|s| (s.id, s.level))
                .collect::<Vec<_>>()
        };
        let structural = order(before) != order(after);
        if structural && order(current) != order(after) {
            return Err(conflict());
        }
        for updated in &after.sections {
            let old = before.sections.iter().find(|s| s.id == updated.id);
            if old == Some(updated) {
                continue;
            }
            let existing = result
                .sections
                .iter_mut()
                .find(|s| s.id == updated.id)
                .ok_or_else(conflict)?;
            if existing != updated {
                return Err(conflict());
            }
            if let Some(original) = old {
                *existing = original.clone();
            }
        }
        if structural {
            let mut kept: HashMap<_, _> = result.sections.drain(..).map(|s| (s.id, s)).collect();
            result.sections = before
                .sections
                .iter()
                .map(|s| kept.remove(&s.id).unwrap_or_else(|| s.clone()))
                .collect();
        }
        result.validate(depth).map_err(|_| conflict())?;
        Ok(result)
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
            Uuid::new_v4(),
            3,
        )
        .unwrap()
    }

    /// A single chapter can contain several groups that define the main reading order.
    fn opening() -> Manuscript {
        let Change::Local(p) = apply(
            None,
            json!({
                "action":"revise","title":"References","reason":"Start","principle":"Access before duration",
                "outline":[{"key":"root","level":1,"title":"Borrowing"},{"key":"rules","level":2,"title":"Access"},
                           {"key":"scope","level":2,"title":"Duration"}],
                "changes":[{"key":"root","markdown":"Borrow without transferring ownership.","seeAlso":["rules"]}]
            }),
        ) else {
            panic!("The initial draft must be readable")
        };
        p.manuscript
    }

    /// A new subdivision is local. Moving an established primary group ahead
    /// of another still requires consent even under a single enclosing title.
    #[test]
    fn primary_order_inside_one_chapter() {
        let original = opening();
        let mut rearranged = json!({
            "action":"revise","reason":"Split access rules",
            "outline":[{"key":"root","level":1,"title":"Borrowing"},{"key":"rules","level":2,"title":"Shared access"},
                       {"key":"exclusive","level":2,"title":"Exclusive access"},{"key":"scope","level":2,"title":"Duration"}]
        });
        let Change::Local(split) = apply(Some(&original), rearranged.clone()) else {
            panic!("A subdivision is local")
        };
        assert_eq!(split.manuscript.sections[1].id, original.sections[1].id);
        assert_eq!(
            split.manuscript.sections[0].see_also,
            vec![original.sections[1].id]
        );
        rearranged["outline"].as_array_mut().unwrap().swap(1, 3);
        assert!(matches!(
            apply(Some(&original), rearranged),
            Change::Review(_)
        ));
        assert!(matches!(
            apply(
                Some(&original),
                json!({"action":"revise","reason":"New perspective","principle":"Development milestones"})
            ),
            Change::Review(_)
        ));
    }

    /// Missing optional links are visible but never discard the prose. A model
    /// cannot remove the explanation under the label of a local edit.
    #[test]
    fn partial_reference_and_body_loss() {
        let original = opening();
        let Change::Local(p) = apply(
            Some(&original),
            json!({"action":"revise","reason":"Add a contrast",
            "changes":[{"key":"rules","markdown":"Only overlapping locations conflict.","seeAlso":["unknown","scope"]}]}),
        ) else {
            panic!("A missing link must not erase a useful correction")
        };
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
            Change::Review(_)
        ));
    }
}
