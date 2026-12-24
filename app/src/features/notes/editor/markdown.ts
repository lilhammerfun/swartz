/** Add Streamdown's double-dollar syntax to Lezer so editing and Word export
 * use the same source positions. Single dollar amounts and code remain literal. */
import { fenceLanguage, inferDiagram } from "../../../lib/diagrams.ts";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import type { MarkdownConfig } from "@lezer/markdown";
import type { SyntaxNode } from "@lezer/common";
import type { EditorState } from "@codemirror/state";

const noteMath: MarkdownConfig = {
  defineNodes: ["MathText"],
  parseInline: [
    {
      name: "MathText",
      /** Consume a complete pair before emphasis and escape markers inside the formula. */
      parse(cx, next, pos) {
        if (next !== 36 || cx.char(pos + 1) !== 36) return -1;
        const end = cx.text.indexOf("$$", pos + 2 - cx.offset);
        if (end === -1) return -1;
        return cx.addElement(cx.elt("MathText", pos, cx.offset + end + 2));
      },
    },
  ],
};

export const noteMarkdown = markdown({
  base: markdownLanguage,
  extensions: noteMath,
});

/** Use Lezer's content ranges to omit Markdown list indents and blockquote markers. */
export function codeText(state: EditorState, node: SyntaxNode) {
  return node
    .getChildren("CodeText")
    .map((part) => state.sliceDoc(part.from, part.to))
    .join("");
}

/** Interpret a complete formula or fenced block without changing its Markdown.
 * The offset is relative so the widget can follow edits earlier in the document. */
export function readPreview(state: EditorState, node: SyntaxNode) {
  const length = node.to - node.from;
  if (node.name === "MathText") {
    let start = node.from + 2;
    let source = "";
    // Lezer preserves repeated blockquote prefixes within a multi-line span.
    for (const quote of node.getChildren("QuoteMark")) {
      source += state.sliceDoc(start, quote.from);
      start = quote.to;
    }
    source += state.sliceDoc(start, node.to - 2);
    return {
      kind: "math" as const,
      source,
      offset: 2,
      length,
      display: source.includes("\n"),
    };
  }
  if (node.name !== "FencedCode" || node.getChildren("CodeMark").length !== 2)
    return;
  const info = node.getChild("CodeInfo");
  const language = info
    ? fenceLanguage(state.sliceDoc(info.from, info.to))
    : "";
  if (language && language !== "math" && language !== "mermaid") return;
  const code = node.getChild("CodeText");
  if (!code) return;
  const source = codeText(state, node);
  const offset = code.from - node.from;
  if (language === "math")
    return { kind: "math" as const, source, offset, length, display: true };
  const model = language ? undefined : inferDiagram(source);
  if (!language && !model) return;
  return { kind: "mermaid" as const, source, model, offset, length };
}
