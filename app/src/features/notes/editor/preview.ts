/** In-place Markdown preview. The syntax tree determines which punctuation is markup;
 * display decorations never rewrite the saved text or enter the undo history. */
import { translate } from "../../../lib/i18n.ts";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { ImagePreview, parseImage } from "./images.ts";
import { edit } from "./commands.ts";

const heading = /^(?:ATX|Setext)Heading([1-6])$/;
const inlineStyles: Record<string, string> = {
  StrongEmphasis: "md-strong",
  Emphasis: "md-em",
  Strikethrough: "md-strike",
  InlineCode: "md-code",
};

/** Extract real headings, including Setext but excluding apparent headings inside code. */
export function outline(state: EditorState) {
  const entries: { from: number; level: number; title: string }[] = [];
  const tree =
    ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  tree.iterate({
    enter({ name, node, from, to }) {
      const match = heading.exec(name);
      if (!match) return;
      // Use parsed marks so literal underscores survive and a single leading #
      // cannot be mistaken for a closing delimiter.
      let start = from;
      let label = "";
      node.cursor().iterate((part) => {
        if (part.name === "Escape") {
          label += state.sliceDoc(start, part.from);
          start = part.from + 1;
          return false;
        }
        if (part.name === "URL" && part.node.parent?.name === "Autolink")
          return;
        if (
          ![
            "HeaderMark",
            "EmphasisMark",
            "StrikethroughMark",
            "CodeMark",
            "LinkMark",
            "LinkTitle",
            "URL",
            "HTMLTag",
          ].includes(part.name)
        )
          return;
        label += state.sliceDoc(start, part.from);
        start = part.to;
        return false;
      });
      const title = (label + state.sliceDoc(start, to))
        .trim()
        .replace(/\s+/g, " ");
      if (title) entries.push({ from, level: Number(match[1]), title });
      return false;
    },
  });
  return entries;
}

/** Only make explicit web and email destinations navigable. Leave other source intact. */
export function linkTarget(raw: string) {
  const value = raw.replace(/^<(.+)>$/, "$1");
  if (/^(?:https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^[^@:\s]+@[^@\s]+$/.test(value)) return "mailto:" + value;
  return null;
}

/** A task edits just its check mark. A bullet and a rule remain passive editor targets. */
class Marker extends WidgetType {
  readonly label: string;
  constructor(label: string) {
    super();
    this.label = label;
  }
  /** Keep existing widgets when scrolling or changing adjacent text. */
  eq(other: Marker) {
    return this.label === other.label;
  }
  /** Resolve the marker position at click time, after any edits above it. */
  toDOM(view: EditorView) {
    if (this.label.endsWith("]")) {
      const box = document.createElement("input");
      box.className = "md-task";
      box.type = "checkbox";
      box.checked = /\[x\]$/i.test(this.label);
      box.setAttribute("aria-label", translate("Toggle task"));
      box.onchange = () => {
        const start = view.posAtDOM(box);
        const from = start + this.label.length - 2;
        edit({
          changes: { from, to: from + 1, insert: box.checked ? "x" : " " },
          scrollIntoView: false,
        })(view);
      };
      return box;
    }
    const marker = document.createElement("span");
    marker.className = this.label ? "md-list-marker" : "md-rule";
    marker.textContent = this.label;
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }
  /** Let CodeMirror handle clicks on passive bullets and rules. */
  ignoreEvent() {
    return this.label.endsWith("]");
  }
}

/** URL destinations and labels are separate in Markdown, including nested emphasis. */
function link(node: SyntaxNode, state: EditorState) {
  const url = node.getChild("URL");
  if (!url) return;
  const href = linkTarget(state.sliceDoc(url.from, url.to));
  if (!href) return;
  const [open, close] = node.getChildren("LinkMark");
  if (!open || !close || open.to >= close.from) return;
  return { href, from: open.to, to: close.from };
}

/** Compute line and inline effects for the viewport. Whole block replacements live in state. */
export function previewDecorations(
  state: EditorState,
  focused: boolean,
  from = 0,
  to = state.doc.length,
): DecorationSet {
  const { doc } = state;
  const active = focused ? doc.lineAt(state.selection.main.head) : null;
  const ranges: Range<Decoration>[] = [];
  /** CodeMirror line decorations must begin at the physical line start. */
  function lineStyle(position: number, name: string) {
    ranges.push(Decoration.line({ class: name }).range(position));
  }
  /** Inline replacement cannot remove line breaks from a view plugin. */
  function hide(start: number, end: number, widget?: WidgetType) {
    if (end > start && doc.lineAt(start).to >= end)
      ranges.push(Decoration.replace({ widget }).range(start, end));
  }
  /** Keep link attributes off the active line so its label and destination can be edited. */
  function mark(start: number, end: number, style: string, href?: string) {
    if (start >= end) return;
    ranges.push(
      Decoration.mark({
        class: style,
        ...(href
          ? {
              tagName: "a",
              attributes: {
                href,
                title: href,
                target: "_blank",
                rel: "noreferrer noopener",
              },
            }
          : {}),
      }).range(start, end),
    );
  }
  syntaxTree(state).iterate({
    from,
    to,
    enter(ref) {
      const { name, from: start, to: end } = ref;
      if (name === "Document") return;
      // A table owns its cell rendering. Edit Markdown must expose the entire source.
      if (name === "Table") return false;
      const line = doc.lineAt(start);
      const editing = active?.from === line.from;
      const touches = !!active && active.from <= end && active.to >= start;
      if (name === "FencedCode" || name === "CodeBlock") {
        const closed =
          name === "FencedCode" &&
          ref.node.getChildren("CodeMark").length === 2;
        const first = Math.max(line.number, doc.lineAt(from).number);
        const last = Math.min(doc.lineAt(end).number, doc.lineAt(to).number);
        for (let n = first; n <= last; n++) {
          const current = doc.line(n);
          const fence =
            closed && (current.from === line.from || current.to === end);
          if (fence && !touches) {
            lineStyle(current.from, "md-hidden-line");
            hide(current.from, current.to);
          } else lineStyle(current.from, "md-code-block");
        }
        return false;
      }
      const level = heading.exec(name)?.[1];
      if (level) {
        const setext = name.startsWith("Setext");
        const last = doc.lineAt(end).number;
        for (let n = line.number; n <= last; n++) {
          const current = doc.line(n);
          if (setext && n === last) {
            if (!touches) {
              lineStyle(current.from, "md-hidden-line");
              hide(current.from, current.to);
            }
          } else lineStyle(current.from, "md-heading md-h" + level);
        }
      } else if (name === "HeaderMark") {
        if (!editing && ref.node.parent?.name.startsWith("ATX")) {
          const leading = ref.node.parent.from === start;
          hide(
            start,
            leading
              ? end +
                  (state.sliceDoc(end, line.to).match(/^[ \t]*/)?.[0].length ??
                    0)
              : end,
          );
        }
      } else if (name === "Escape" && !editing) {
        hide(start, start + 1);
      } else if (inlineStyles[name]) {
        if (!touches) mark(start, end, inlineStyles[name]);
      } else if (
        ["EmphasisMark", "StrikethroughMark", "CodeMark"].includes(name)
      ) {
        const parent = ref.node.parent;
        if (
          !parent ||
          !active ||
          active.from > parent.to ||
          active.to < parent.from
        )
          hide(start, end);
      } else if (
        name === "Image" ||
        name === "HTMLTag" ||
        name === "HTMLBlock"
      ) {
        const image = parseImage(state, ref.node);
        if (image && (!touches || image.src.startsWith("data:")))
          hide(
            start,
            end,
            new ImagePreview(
              image,
              end - start,
              start === line.from && end === line.to,
            ),
          );
        return false;
      } else if (name === "Link" || name === "Autolink") {
        const target = link(ref.node, state);
        if (!touches && target && line.to >= end) {
          hide(start, target.from);
          mark(target.from, target.to, "md-link", target.href);
          hide(target.to, end);
        }
      } else if (name === "URL") {
        const parent = ref.node.parent?.name;
        if (
          !editing &&
          parent !== "Image" &&
          parent !== "Link" &&
          parent !== "Autolink" &&
          parent !== "LinkReference"
        ) {
          const href = linkTarget(state.sliceDoc(start, end));
          if (href) mark(start, end, "md-link", href);
        }
      } else if (name === "QuoteMark") {
        lineStyle(line.from, "md-quote");
        if (!editing)
          hide(start, end + (state.sliceDoc(end, end + 1) === " " ? 1 : 0));
      } else if (name === "ListMark") {
        const task = ref.node.nextSibling?.getChild("TaskMarker");
        const markerEnd = task?.to ?? end;
        const label = state.sliceDoc(start, markerEnd);
        const spaces =
          state.sliceDoc(markerEnd, line.to).match(/^[ \t]*/)?.[0].length ?? 0;
        hide(
          start,
          markerEnd + spaces,
          new Marker(!task && label.length === 1 ? "•" : label),
        );
      } else if (name === "HorizontalRule" && !editing) {
        hide(start, end, new Marker(""));
      }
    },
  });
  return Decoration.set(ranges, true);
}

/** Recompute on focus and asynchronous parse completion as well as visible text changes. */
export const liveMarkdown = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = previewDecorations(
        view.state,
        view.hasFocus,
        view.viewport.from,
        view.viewport.to,
      );
    }
    /** Reflect focus, scrolling and background parsing even without a text edit. */
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        const { view } = update;
        this.decorations = previewDecorations(
          update.state,
          view.hasFocus,
          view.viewport.from,
          view.viewport.to,
        );
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    // Keep navigation and deletion out of the middle of a hidden data URL.
    provide: (plugin) =>
      EditorView.atomicRanges.of(
        (view) =>
          view.plugin(plugin)?.decorations.update({
            filter: (_from, _to, value) =>
              value.spec.widget instanceof ImagePreview,
          }) ?? Decoration.none,
      ),
  },
);
