/** Translate CodeMirror source selections to the compact visible text used by saved note discussions. */
import { markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { contentLength } from "../../chat/answer-markdown.ts";
import type { DocumentExcerpt } from "../../../lib/types.ts";

// These nodes occupy source space without contributing letters to a rendered
// passage. Skipping the whole subtree also excludes alt text and link definitions.
const nonText = new Set([
  "TableDelimiter",
  "TaskMarker",
  "HorizontalRule",
  "CodeInfo",
  "Image",
  "HTMLTag",
  "HTMLBlock",
  "Comment",
  "CommentBlock",
  "LinkReference",
  "LinkTitle",
  "LinkLabel",
]);

/** Count rendered text from the start of the note, including off-screen blocks.
 * Use source positions to distinguish identical phrases. Only an explicit follow-up
 * needs this traversal; copying and quoting into an existing chat keep the Markdown. */
export function editorExcerpt(
  state: EditorState,
  from: number,
  to: number,
): DocumentExcerpt | undefined {
  const tree =
    ensureSyntaxTree(state, to) ??
    markdownLanguage.parser.parse(state.doc.toString());
  let cursor = 0;
  let start = 0;
  let quote = "";
  /** Include only the visible gap between consecutive pieces of Markdown syntax. */
  function include(end: number) {
    if (cursor < from)
      start += contentLength(state.sliceDoc(cursor, Math.min(from, end)));
    if (end > from) quote += state.sliceDoc(Math.max(cursor, from), end);
  }
  tree.iterate({
    to,
    enter(node) {
      const { name } = node;
      if (node.from >= to) return false;
      // A bare or automatically linked URL is visible. A named link's target is not.
      if (
        name.endsWith("Mark") ||
        nonText.has(name) ||
        (name === "URL" && node.node.parent?.name === "Link") ||
        name === "Escape"
      ) {
        include(node.from);
        cursor = name === "Escape" ? node.from + 1 : node.to;
        return false;
      }
    },
  });
  if (cursor < to) include(to);
  quote = quote.trim();
  if (!quote) return;
  return {
    quote,
    sourceRanges: [{ start, end: start + contentLength(quote) }],
  };
}
