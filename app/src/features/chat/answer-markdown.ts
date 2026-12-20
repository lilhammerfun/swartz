/** Keep selections anchored to the Markdown positions produced by Streamdown's own parser. */
import type { ElementContent, Root } from "hast";
import type { SourceRange } from "../../lib/types.ts";

/** Wrap the sanitized answer once, keeping its top-level nodes and rendered children paired.
 * Parsing separate strings would lose references shared across blocks. */
export function wrapAnswer() {
  return (tree: Root) => {
    const children = tree.children.filter(
      (node): node is ElementContent =>
        node.type === "element" ||
        (node.type === "text" && !!node.value.trim()),
    );
    // KaTeX replaces the entire pre node. Keep its source range on a stable
    // parent so the rendered equation can still be selected as Markdown.
    for (const [index, child] of children.entries()) {
      if (child.type !== "element" || child.tagName !== "pre") continue;
      const code = child.children[0];
      const classes = code?.type === "element" && code.properties.className;
      if (Array.isArray(classes) && classes.includes("language-math")) {
        children[index] = {
          type: "element",
          tagName: "div",
          properties: {},
          position: child.position,
          children: [child],
        };
      }
    }
    tree.children = [
      { type: "element", tagName: "answer-body", properties: {}, children },
    ];
  };
}

/** One block in reading order. The original Markdown stays in the message. */
export type AnswerBlock = {
  /** Source offsets are UTF-16 offsets, like JavaScript's slice and DOM text ranges. */
  start: number;
  /** Exclusive source end, before the gap to the next block. */
  end: number;
  /** Rendered quotation for follow-ups, without buttons or generated citation labels. */
  quote: string;
};

/** Retain structural whitespace from the parser, including boundaries between table cells. */
function visibleText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "br") return "\n";
  if (["table", "thead", "tbody", "tr"].includes(node.tagName))
    return node.children
      .filter((child) => child.type === "element")
      .map(visibleText)
      .join(node.tagName === "tr" ? "\t" : "\n");
  return node.children.map(visibleText).join("");
}

/** Synthesized elements such as footnote sections may not point to a source block. */
export function answerBlock(node: ElementContent): AnswerBlock | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start == null || end == null || end <= start) return;
  return { start, end, quote: visibleText(node).trim() };
}

/** Toggle one block or extend the last click. Always return unique indexes in reading order. */
export function toggleBlock(current: number[], index: number, anchor?: number) {
  const next = new Set(current);
  if (anchor === undefined && next.has(index)) {
    next.delete(index);
  } else {
    const from = Math.min(index, anchor ?? index);
    const to = Math.max(index, anchor ?? index);
    for (let i = from; i <= to; i++) next.add(i);
  }
  return Array.from(next).sort((a, b) => a - b);
}

/** Preserve gaps between adjacent selections. Only omissions introduce a new blank line. */
export function selectedBlocks(
  source: string,
  blocks: (AnswerBlock | undefined)[],
  indexes: number[],
) {
  const selected = new Set(indexes);
  const passages: string[] = [];
  let markdown = "";
  let last: AnswerBlock | undefined;
  const sourceRanges: SourceRange[] = [];
  let cursor = 0;
  let complete = true;
  let unquotedText = false;
  for (const [index, block] of blocks.entries()) {
    if (!block) continue;
    const start = cursor;
    cursor += contentLength(block.quote);
    if (!selected.has(index)) {
      complete = false;
      unquotedText ||= !!block.quote;
      last = undefined;
      continue;
    }
    if (markdown)
      markdown += last ? source.slice(last.end, block.start) : "\n\n";
    markdown += source.slice(block.start, block.end);
    if (block.quote) {
      passages.push(block.quote);
      sourceRanges.push({ start, end: cursor });
    }
    last = block;
  }
  return {
    markdown: complete ? source : markdown,
    passages,
    sourceRanges,
    canFollowUp: unquotedText && passages.length > 0,
  };
}

/** Split saved positions at block boundaries without marking gaps or the cards
 * themselves. An unresolved quote remains readable at the end of the answer. */
export function branchPassages(
  blocks: (AnswerBlock | undefined)[],
  ranges: SourceRange[] | null | undefined,
  quote: string | null,
) {
  const parts: { index: number; start: number; quote: string }[] = [];
  if (!ranges?.length || !quote) return parts;
  let cursor = 0;
  let i = 0;
  for (const [index, block] of blocks.entries()) {
    if (!block || i === ranges.length) continue;
    const text = block.quote.replace(/\s/g, "");
    const end = cursor + text.length;
    while (i < ranges.length && ranges[i].start < end) {
      const span = ranges[i];
      const start = Math.max(span.start - cursor, 0);
      const part = text.slice(start, span.end - cursor);
      if (part) parts.push({ index, start, quote: part });
      if (span.end > end) break;
      i++;
    }
    cursor = end;
  }
  return i === ranges.length &&
    parts.map((p) => p.quote).join("") === quote.replace(/\s/g, "")
    ? parts
    : [];
}

/** Ignore layout-only whitespace when comparing browser and parser positions. */
export function contentLength(text: string) {
  return text.replace(/\s/g, "").length;
}

/** Convert a visible character range to a substring, preserving internal whitespace.
 * Use the original spelling when the renderer unescaped punctuation or decoded entities. */
function textSlice(value: string, raw: string, from: number, to: number) {
  const chars = Array.from(value.matchAll(/\S/g), (m) => m.index);
  // A selection continuing into a sibling owns the separating whitespace.
  const start = from < 0 ? 0 : chars[from];
  const end = to > chars.length ? value.length : chars[to - 1] + 1;
  const offset = raw.indexOf(value);
  if (offset >= 0) return raw.slice(offset + start, offset + end);
  // Escapes and entities occupy more source characters than their rendered value.
  const tokens = Array.from(
    raw.matchAll(
      /\\[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);|./gis,
    ),
  );
  if (tokens.length === value.length)
    return raw.slice(
      tokens[start].index,
      tokens[end - 1].index + tokens[end - 1][0].length,
    );
  return value.slice(start, end);
}

/** Keep embedded subthread controls and code headers out of the user's quotation. */
export function quoteSlice(node: ElementContent, from: number, to: number) {
  const value = visibleText(node);
  const length = contentLength(value);
  if (from >= length || to <= from) return "";
  if (from === 0 && to >= length) return value.trim();
  return textSlice(value, value, from, Math.min(to, length));
}

/** Copy complete Markdown constructs verbatim. A cut through a styled word
 * takes only the selected characters, never an unmatched opening or closing marker. */
export function markdownSlice(
  source: string,
  node: ElementContent,
  from: number,
  to: number,
): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  const value = visibleText(node);
  const length = contentLength(value);
  if (to <= from || !length || from >= length || to <= 0) return "";
  const raw = start != null && end != null ? source.slice(start, end) : value;
  if (node.type === "text") return textSlice(value, raw, from, to);
  // Cell positions include the pipes. Keep them only at boundaries crossed by
  // the range so one cell reads as "two" and adjacent cells as "one | two".
  const cell =
    node.type === "element" && (node.tagName === "td" || node.tagName === "th");
  if (from <= 0 && to >= length && !cell) return raw;
  if (
    node.type !== "element" ||
    node.tagName === "pre" ||
    node.tagName === "code"
  )
    return textSlice(value, raw, from, to);

  let cursor = 0;
  let previousEnd = cell && from < 0 ? start : undefined;
  let result = "";
  for (const child of node.children) {
    const next = cursor + contentLength(visibleText(child));
    if (cursor < to && next > from && next > cursor) {
      const childStart = child.position?.start.offset;
      if (previousEnd != null && childStart != null)
        result += source.slice(previousEnd, childStart);
      result += markdownSlice(source, child, from - cursor, to - cursor);
      previousEnd = child.position?.end.offset;
    }
    cursor = next;
    if (cursor >= to) break;
  }
  if (cell && to > length && previousEnd != null && end != null)
    result += source.slice(previousEnd, end);
  return result;
}
