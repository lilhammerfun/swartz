/** Multi-line previews affect vertical layout, so CodeMirror must receive them directly
 * from state before computing the viewport. Entering a block exposes its original source. */
import { translate } from "../../../lib/i18n.ts";
import { syntaxTree } from "@codemirror/language";
import {
  StateEffect,
  StateField,
  type EditorState,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { TableWidget } from "./TableEditor";
import { readTable } from "./table";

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
  readonly code: string;
  readonly offset: number;
  constructor(code: string, offset: number) {
    super();
    this.code = code;
    this.offset = offset;
  }
  /** Unrelated document edits do not require a fresh Mermaid render. */
  eq(other: Diagram) {
    return this.code === other.code && this.offset === other.offset;
  }
  /** Focus the first diagram source line at the widget's current position. */
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.className = "md-diagram";
    button.type = "button";
    button.setAttribute("aria-label", translate("Edit Mermaid diagram"));
    button.setAttribute("aria-busy", "true");
    button.onclick = () => {
      view.dispatch({
        selection: { anchor: view.posAtDOM(button) + this.offset },
      });
      view.focus();
    };
    void this.render(button, view);
    return button;
  }
  /** A diagram with invalid syntax remains editable and never blocks autosave. */
  private async render(button: HTMLButtonElement, view: EditorView) {
    try {
      const { default: mermaid } = await import("mermaid");
      if (!button.isConnected) return;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        htmlLabels: false,
        suppressErrorRendering: true,
        theme: "neutral",
      });
      const { svg } = await mermaid.render(
        "diagram-" + crypto.randomUUID(),
        this.code,
      );
      if (!button.isConnected) return;
      const image = document.createElement("img");
      image.alt = translate("Mermaid diagram");
      image.onload = () => view.requestMeasure();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      button.replaceChildren(image);
    } catch {
      button.textContent = translate(
        "Unable to display diagram. Edit Mermaid source",
      );
    } finally {
      button.removeAttribute("aria-busy");
      if (button.isConnected) view.requestMeasure();
    }
  }
}

/** Only entering or leaving a block changes its visibility as the caret moves. */
function editingBlock(state: EditorState) {
  if (!state.field(focused)) return -1;
  const { head } = state.selection.main;
  const top = syntaxTree(state).topNode;
  const next = top.childAfter(head);
  const node = next && next.from <= head ? next : top.childBefore(head);
  if (
    node &&
    node.from <= head &&
    node.to >= head &&
    (node.name === "Table" || node.name === "FencedCode")
  )
    return node.from;
  return -1;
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
    const { from, to } = node;
    if (from === editing) continue;
    let widget: WidgetType | undefined;
    if (node.name === "Table") {
      const source = state.sliceDoc(from, to);
      const table = readTable(source, node);
      if (table) widget = new TableWidget(table, source);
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
