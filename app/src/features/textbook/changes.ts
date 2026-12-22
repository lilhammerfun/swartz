/** Match immutable textbook sections by identity, then align the selected section's Markdown blocks. */
import { diffArrays, diffChars } from "diff";
import { parseMarkdownIntoBlocks } from "streamdown";
import { numbered, type Manuscript } from "./book.ts";

type Heading = ReturnType<typeof numbered>[number];
export type ChangeKind = "Added" | "Removed" | "Moved" | "Renamed" | "Edited";

/** One entry in the change index. A move can also include an edit or a rename. */
export type SectionChange = {
  /** Stable section ID shared by the two editions. */
  id: string;
  /** Absent for an addition. */
  before?: Heading;
  /** Absent for a removal. */
  after?: Heading;
  /** Only observable differences, independent of the editor's rationale. */
  kinds: ChangeKind[];
};

/** Resolve parent identities before comparing siblings. Renumbering alone is not a move. */
function outlineIndex(book: Manuscript) {
  const headings = numbered(book);
  const ancestors: string[] = [];
  const children = new Map<string | undefined, string[]>();
  for (const section of headings) {
    const parent = ancestors[section.level - 2];
    ancestors[section.level - 1] = section.id;
    const siblings = children.get(parent) ?? [];
    siblings.push(section.id);
    children.set(parent, siblings);
  }
  return { headings, children, byId: new Map(headings.map((s) => [s.id, s])) };
}

/** Use a common subsequence per parent so inserting a chapter doesn't flag every later chapter. */
export function compareSections(
  left: Manuscript,
  right: Manuscript,
): SectionChange[] {
  const old = outlineIndex(left);
  const next = outlineIndex(right);
  const stationary = new Set<string>();
  for (const [parent, ids] of next.children) {
    for (const chunk of diffArrays(old.children.get(parent) ?? [], ids)) {
      if (!chunk.added && !chunk.removed)
        for (const id of chunk.value) stationary.add(id);
    }
  }
  const rows: SectionChange[] = [];
  for (const after of next.headings) {
    const before = old.byId.get(after.id);
    const kinds: ChangeKind[] = [];
    if (!before) kinds.push("Added");
    else {
      if (!stationary.has(after.id) || before.level !== after.level)
        kinds.push("Moved");
      if (before.title !== after.title) kinds.push("Renamed");
      if (before.markdown !== after.markdown) kinds.push("Edited");
    }
    if (kinds.length) rows.push({ id: after.id, before, after, kinds });
  }
  for (const before of old.headings)
    if (!next.byId.has(before.id))
      rows.push({ id: before.id, before, kinds: ["Removed"] });
  return rows;
}

/** A shared row occupies the same vertical space on both sides of a split review. */
export type BlockChange = {
  /** Before and after are complete Markdown fragments. Missing sides are genuine insertions or removals. */
  before?: string;
  /** Replacement fragment, or the original block when context is expanded. */
  after?: string;
  /** Consecutive unchanged blocks are collapsed together. */
  unchanged?: number;
};

/** Keep tables, fenced code and other composite blocks intact when pairing replacements. */
function blockKind(text: string) {
  return (
    /^(?:#{1,6}(?=\s)|```|~~~|\||>|[-+*](?=\s)|\d+\.|\$\$)/u.exec(
      text.trimStart(),
    )?.[0] ?? "paragraph"
  );
}

/** Anchor on exact blocks first. Within a replacement, pair like structures in reading order. */
export function compareBlocks(before: string, after: string): BlockChange[] {
  const blocks = (value: string) =>
    parseMarkdownIntoBlocks(value)
      .map((s) => s.trimEnd())
      .filter(Boolean);
  const rows: BlockChange[] = [];
  let removed: string[] = [],
    added: string[] = [];
  /** Flush one gap between equal anchors, preserving both original reading orders. */
  function flush() {
    if (!removed.length && !added.length) return;
    let i = 0,
      j = 0;
    for (const chunk of diffArrays(
      removed.map(blockKind),
      added.map(blockKind),
    )) {
      for (let k = 0; k < chunk.count; k++) {
        rows.push({
          before: chunk.added ? undefined : removed[i++],
          after: chunk.removed ? undefined : added[j++],
        });
      }
    }
    removed = [];
    added = [];
  }
  for (const chunk of diffArrays(blocks(before), blocks(after))) {
    if (chunk.added) added = chunk.value;
    else if (chunk.removed) removed = chunk.value;
    else {
      flush();
      const body = chunk.value.join("\n\n");
      rows.push({ before: body, after: body, unchanged: chunk.count });
    }
  }
  flush();
  return rows;
}

/** Return UTF-16 source offsets for the Markdown renderer. Large rewrites keep block highlighting. */
export function changedRanges(before: string, after: string) {
  const left: { start: number; end: number }[] = [],
    right: { start: number; end: number }[] = [];
  let a = 0,
    b = 0;
  for (const part of diffChars(before, after, { maxEditLength: 512 }) ?? []) {
    const n = part.value.length;
    if (part.removed) left.push({ start: a, end: a + n });
    if (part.added) right.push({ start: b, end: b + n });
    if (!part.added) a += n;
    if (!part.removed) b += n;
  }
  return { left, right };
}
