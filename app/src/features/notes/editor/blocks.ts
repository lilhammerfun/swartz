/** Multi-line previews affect vertical layout, so CodeMirror must receive them directly
 * from state before computing the viewport. Entering a block exposes its original source. */
import { translate } from "../../../lib/i18n.ts";
import { renderDiagram } from "../../../lib/diagrams.ts";
import { syntaxTree } from "@codemirror/language";
import {
  StateEffect,
  StateField,
  Facet,
  type EditorState,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { TableWidget } from "./TableEditor";
import { readTableAt } from "./table";
import { blockAt, blockFrame } from "./commands";
import { readPreview } from "./markdown.ts";
import katex from "katex";
import { NodeWeakMap } from "@lezer/common";

/** Share the already-rendered, inert diagram with the note's modal. */
export type DiagramPreview = {
  /** Image URL used for both the inline preview and the enlarged view. */
  src: string;
  /** Intrinsic SVG width in CSS pixels, if Mermaid provided a viewBox. */
  width?: number;
};
export const expandDiagram = Facet.define<(diagram: DiagramPreview) => void>();

const focus = StateEffect.define<boolean>();
const focused = StateField.define({
  create: () => false,
  /** A toolbar click or an embedded cell can release the main editing caret. */
  update(previous, tr) {
    return tr.effects.find((effect) => effect.is(focus))?.value ?? previous;
  },
});

/** Use KaTeX for formulas and inert images for diagrams. Both expose the original source on click. */
class Preview extends WidgetType {
  /** Inert images cannot inherit the workspace's diagram preference. */
  private appearance?: MutationObserver;
  /** Source, optional parsed model and relative positions within the fenced block. */
  readonly block: NonNullable<ReturnType<typeof readPreview>>;
  /** Keep positions relative so edits above the diagram can reuse the widget. */
  constructor(block: Preview["block"]) {
    super();
    this.block = block;
  }
  /** Unrelated document edits do not require a fresh Mermaid render. */
  eq(other: Preview) {
    return (
      this.block.kind === other.block.kind &&
      this.block.source === other.block.source &&
      this.block.offset === other.block.offset &&
      this.block.length === other.block.length
    );
  }
  /** Keep single-line math in its sentence and give display blocks paragraph controls. */
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    const inline = this.block.kind === "math" && !this.block.display;
    const panel = document.createElement("span");
    const frame = inline ? button : blockFrame(view, panel, this.block.length);
    button.onclick = () => {
      // Focus before dispatch so CodeMirror cannot schedule a blur transaction
      // while replacing the clicked button with its editable source.
      const anchor = view.posAtDOM(frame) + this.block.offset;
      view.focus();
      view.dispatch({ selection: { anchor } });
    };
    if (this.block.kind === "math") {
      button.className = inline
        ? "md-formula"
        : "md-formula md-formula-display";
      button.setAttribute("aria-label", this.block.source);
      katex.render(this.block.source, button, {
        displayMode: !inline,
        throwOnError: false,
      });
      if (!inline) panel.append(button);
      return frame;
    }
    panel.className = "md-diagram-panel";
    button.className = "md-diagram";
    button.setAttribute("aria-label", translate("Edit Mermaid diagram"));
    button.setAttribute("aria-busy", "true");
    panel.append(button);
    // CodeMirror attaches the widget after toDOM returns. Measure its real width then.
    queueMicrotask(() => {
      if (button.isConnected) void this.render(button, view);
    });
    return frame;
  }
  /** A diagram with invalid syntax remains editable and never blocks autosave. */
  private async render(button: HTMLButtonElement, view: EditorView) {
    try {
      const { svg } = await renderDiagram(
        "diagram-" + crypto.randomUUID(),
        this.block.source,
        button.clientWidth,
        { theme: "neutral", htmlLabels: false },
        this.block.model,
      );
      if (!button.isConnected) return;
      const image = document.createElement("img");
      image.alt = translate("Mermaid diagram");
      image.onload = () => view.requestMeasure();
      /** Update the isolated document without rebuilding the diagram or changing the note. */
      const show = () => {
        const themed =
          document.documentElement.dataset.diagramColor === "theme";
        const source = themed
          ? svg.replace("<svg ", '<svg data-diagram-color="theme" ')
          : svg;
        image.src =
          "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
      };
      show();
      this.appearance = new MutationObserver(show);
      this.appearance.observe(document.documentElement, {
        attributeFilter: ["data-diagram-color"],
      });
      button.replaceChildren(image);
      const expand = document.createElement("button");
      expand.type = "button";
      expand.className = "md-expand-diagram";
      expand.title = translate("Expand diagram");
      expand.setAttribute("aria-label", expand.title);
      expand.textContent = "⤢";
      expand.onclick = () => {
        // Responsive Mermaid SVGs report a 300px intrinsic image width even
        // for wide graphs. Read only the viewBox from the detached document.
        const root = new DOMParser().parseFromString(
          svg,
          "image/svg+xml",
        ).documentElement;
        const width =
          root instanceof SVGSVGElement ? root.viewBox.baseVal.width : 0;
        view.state.facet(expandDiagram)[0]?.({
          src: image.src,
          width: Math.ceil(width) || undefined,
        });
      };
      button.after(expand);
    } catch {
      button.textContent = translate(
        "Unable to display diagram. Edit Mermaid source",
      );
    } finally {
      button.removeAttribute("aria-busy");
      if (button.isConnected) view.requestMeasure();
    }
  }
  /** Stop updating the image once CodeMirror removes this preview. */
  destroy() {
    this.appearance?.disconnect();
  }
}

/** Only entering or leaving a block changes its visibility as the caret moves. */
function editingBlock(state: EditorState) {
  if (!state.field(focused)) return -1;
  return blockAt(state, state.selection.main.head)?.from ?? -1;
}

// Lezer reuses unchanged syntax nodes between edits. Avoid reparsing diagrams
// whenever a user types elsewhere, without retaining removed note contents.
const previews = new NodeWeakMap<Preview["block"] | null>();

/** Walk nested fences as well as top-level blocks. A table owns its own cell previews. */
function build(state: EditorState) {
  const ranges: Range<Decoration>[] = [];
  const editing = editingBlock(state);
  syntaxTree(state).iterate({
    enter({ name, node, from, to }) {
      if (name === "Table") {
        if (node.parent?.name === "Document" && editing !== from) {
          const table = readTableAt(state, node);
          if (table) {
            from -= table.offset;
            const widget = new TableWidget(table, state.sliceDoc(from, to));
            ranges.push(
              Decoration.replace({ block: true, widget }).range(from, to),
            );
          }
        }
        return false;
      }
      if (name !== "FencedCode" && name !== "MathText") return;
      if (editing === from) return false;
      let preview = previews.get(node);
      if (preview === undefined) {
        preview = readPreview(state, node) ?? null;
        previews.set(node, preview);
      }
      if (preview) {
        const block = preview.kind === "mermaid" || preview.display;
        ranges.push(
          Decoration.replace({ block, widget: new Preview(preview) }).range(
            from,
            to,
          ),
        );
      }
      return false;
    },
  });
  return Decoration.set(ranges);
}

const blocks = StateField.define({
  create: build,
  /** Retain all existing widgets during ordinary cursor movement. */
  update(previous, tr) {
    if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state))
      return build(tr.state);
    if (
      (tr.selection || tr.effects.some((effect) => effect.is(focus))) &&
      editingBlock(tr.startState) !== editingBlock(tr.state)
    )
      return build(tr.state);
    return previous;
  },
  provide: (field) => EditorView.decorations.from(field),
});
export const blockPreview = [
  EditorView.focusChangeEffect.of((_, value) => focus.of(value)),
  focused,
  blocks,
];
