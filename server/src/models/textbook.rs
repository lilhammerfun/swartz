//! Private book revisions. The editor uses stable keys shared with its knowledge map.
//! The application assigns enduring IDs, checks the outline and decides whether
//! a proposed revision requires the reader's consent before it can take effect.
use super::{Error, Result, conversation::visible_blocks, nonempty};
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
    /// Consider future completed answers automatically. Defaults to explicit selection.
    #[serde(default)]
    pub auto_systematize: bool,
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
    /// Required for revise and restructure. Summarize the change and its
    /// benefit for version history, separately from the book's prose.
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

    /// The author receives the outline and can read sections on demand.
    /// Inline the manuscript and evidence only when read_sections is unavailable.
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
        json!({"title":self.title,"principle":self.principle,"sections":sections})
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
            // A casual first exchange need not create an empty edition.
            return Ok(Change::Unchanged);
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
        // The missing summary belongs to the model's edit, not the learner's input.
        nonempty(&edit.reason).map_err(|_| Error::Invalid("invalid_book_edit"))?;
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

    /// Resolve the second occurrence in the exact block, preserving a table
    /// header but excluding unrelated rows, paragraphs and link destinations.
    #[test]
    fn selected_blocks_follow_the_rendered_occurrence() {
        let mut book = opening();
        book.sections[1].markdown = "对象不在这里。\n\n[![对象](https://example.org/diagram.png)](https://example.org)\n\n## 维修\n\n这个**对象**属于[设备](https://example.org)。\n\n|状态|含义|\n|---|---|\n|A|待修|\n|B|已修|\n\n其他内容。".into();
        let mut selection = Selection {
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
            Manuscript::edit(Some(&book), edit, Uuid::new_v4(), 3),
            Err(Error::Invalid("invalid_book_edit"))
        ));
        assert!(matches!(
            apply(Some(&book), json!({"action":"unchanged"})),
            Change::Unchanged
        ));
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
