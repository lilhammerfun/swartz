/** Multi-line previews affect vertical layout, so CodeMirror must receive them directly
 * from state before computing the viewport. Entering a block exposes its original source. */
import { translate } from "../../../lib/i18n.ts";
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

/** Render diagrams locally as inert images. Never insert generated markup into the editor. */
class Diagram extends WidgetType {
  /** Inert images cannot inherit the workspace's diagram preference. */
  private appearance?: MutationObserver;
  /** Mermaid content without the surrounding Markdown fences. */
  readonly code: string;
  /** First editable character relative to the opening fence. */
  readonly offset: number;
  /** Entire source range used by the paragraph controls. */
  readonly length: number;
  /** Keep positions relative so edits above the diagram can reuse the widget. */
  constructor(code: string, offset: number, length: number) {
    super();
    this.code = code;
    this.offset = offset;
    this.length = length;
  }
  /** Unrelated document edits do not require a fresh Mermaid render. */
  eq(other: Diagram) {
    return (
      this.code === other.code &&
      this.offset === other.offset &&
      this.length === other.length
    );
  }
  /** Focus the first diagram source line at the widget's current position. */
  toDOM(view: EditorView) {
    const panel = document.createElement("span");
    panel.className = "md-diagram-panel";
    const frame = blockFrame(view, panel, this.length);
    const button = document.createElement("button");
    button.className = "md-diagram";
    button.type = "button";
    button.setAttribute("aria-label", translate("Edit Mermaid diagram"));
    button.setAttribute("aria-busy", "true");
    button.onclick = () => {
      view.dispatch({
        selection: { anchor: view.posAtDOM(frame) + this.offset },
      });
      view.focus();
    };
    panel.append(button);
    void this.render(button, view);
    return frame;
  }
  /** A diagram with invalid syntax remains editable and never blocks autosave. */
  private async render(button: HTMLButtonElement, view: EditorView) {
    try {
      const { renderDiagram } = await import("../../../lib/diagrams");
      if (!button.isConnected) return;
      const { svg } = await renderDiagram(
        "diagram-" + crypto.randomUUID(),
        this.code,
        button.clientWidth,
        { theme: "neutral", htmlLabels: false },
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

/** Restrict block replacements to complete top-level Markdown constructs. */
function build(state: EditorState) {
  const ranges: Range<Decoration>[] = [];
  const editing = editingBlock(state);
  for (
    let node = syntaxTree(state).topNode.firstChild;
    node;
    node = node.nextSibling
  ) {
    let from = node.from;
    const to = node.to;
    if (from === editing) continue;
    let widget: WidgetType | undefined;
    if (node.name === "Table") {
      const table = readTableAt(state, node);
      if (table) {
        from -= table.offset;
        widget = new TableWidget(table, state.sliceDoc(from, to));
      }
    } else if (node.name === "FencedCode") {
      const info = node.getChild("CodeInfo");
      const code = node.getChild("CodeText");
      if (
        info &&
        code &&
        state.sliceDoc(info.from, info.to).trim() === "mermaid" &&
        node.getChildren("CodeMark").length === 2
      ) {
        widget = new Diagram(
          state.sliceDoc(code.from, code.to),
          code.from - from,
          to - from,
        );
      }
    }
    if (widget)
      ranges.push(Decoration.replace({ block: true, widget }).range(from, to));
  }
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
