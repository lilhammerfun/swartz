"use client";
/** CodeMirror keeps Markdown as the document; inactive syntax is styled in place for reading. */
import { useEffect, useRef, type ReactNode } from "react";
import {
  IconH2,
  IconBold,
  IconItalic,
  IconQuote,
  IconList,
  IconLink,
  IconCode,
  IconArrowBackUp,
  IconArrowForwardUp,
} from "@tabler/icons-react";
import { Separator } from "@/components/ui/separator";
import { IconButton } from "@/components/ui/controls";
import { Annotation, EditorState, RangeSetBuilder } from "@codemirror/state";
import {
  EditorView,
  Decoration,
  ViewPlugin,
  keymap,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo,
  redo,
  isolateHistory,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  syntaxTree,
  syntaxHighlighting,
  defaultHighlightStyle,
} from "@codemirror/language";

const externalReplacement = Annotation.define<boolean>();

/** Decorate semantic spans while exposing source punctuation on the active line. */
function decorations(view: EditorView): DecorationSet {
  const spans: { from: number; to: number; value: Decoration }[] = [];
  const active = view.state.doc.lineAt(view.state.selection.main.head);
  syntaxTree(view.state).iterate({
    enter(node) {
      const line = view.state.doc.lineAt(node.from);
      const editing = view.hasFocus && active.number === line.number;
      if (/^ATXHeading[1-6]$/.test(node.name))
        spans.push({
          from: line.from,
          to: line.from,
          value: Decoration.line({
            class: `md-heading md-h${node.name.slice(-1)}`,
          }),
        });
      if (node.name === "StrongEmphasis")
        spans.push({
          from: node.from,
          to: node.to,
          value: Decoration.mark({ class: "md-strong" }),
        });
      if (node.name === "Emphasis")
        spans.push({
          from: node.from,
          to: node.to,
          value: Decoration.mark({ class: "md-em" }),
        });
      if (node.name === "InlineCode")
        spans.push({
          from: node.from,
          to: node.to,
          value: Decoration.mark({ class: "md-code" }),
        });
      if (node.name === "Blockquote")
        spans.push({
          from: line.from,
          to: line.from,
          value: Decoration.line({ class: "md-quote" }),
        });
      if (
        !editing &&
        ["HeaderMark", "EmphasisMark", "CodeMark", "QuoteMark"].includes(
          node.name,
        )
      )
        spans.push({
          from: node.from,
          to: node.to,
          value: Decoration.mark({ class: "md-syntax" }),
        });
    },
  });
  spans.sort(
    (a, b) =>
      a.from - b.from || a.value.startSide - b.value.startSide || a.to - b.to,
  );
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of spans) builder.add(item.from, item.to, item.value);
  return builder.finish();
}
const liveMarkdown = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged
      )
        this.decorations = decorations(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Mount one editor per note view and update content only when an external replacement is requested. */
export default function MarkdownEditor({
  value,
  onChange,
  onSave,
  toolbarActions,
  documentHeading,
  focus,
  onFocused,
}: {
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  toolbarActions?: ReactNode;
  documentHeading?: ReactNode;
  focus?: { from: number; to: number };
  onFocused?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const save = useRef(onSave);
  save.current = onSave;
  const focused = useRef(onFocused);
  focused.current = onFocused;
  useEffect(() => {
    if (!container.current) return;
    const view = new EditorView({
      parent: container.current,
      state: EditorState.create({
        doc: focus ? value.slice(0, focus.from) : value,
        extensions: [
          markdown(),
          history(),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                save.current();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          syntaxHighlighting(defaultHighlightStyle),
          EditorView.lineWrapping,
          placeholder("Start writing or paste something from a chat…"),
          liveMarkdown,
          EditorView.contentAttributes.of({ "aria-label": "Note content" }),
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              !update.transactions.some((t) =>
                t.annotation(externalReplacement),
              )
            )
              change.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = null;
    };
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    // Preserve unchanged text, selection mapping and undo history when another action appends a fragment.
    let from = 0;
    while (
      from < current.length &&
      from < value.length &&
      current[from] === value[from]
    )
      from++;
    let oldEnd = current.length;
    let newEnd = value.length;
    while (
      oldEnd > from &&
      newEnd > from &&
      current[oldEnd - 1] === value[newEnd - 1]
    ) {
      oldEnd--;
      newEnd--;
    }
    view.dispatch({
      changes: { from, to: oldEnd, insert: value.slice(from, newEnd) },
      annotations: [externalReplacement.of(true), isolateHistory.of("full")],
    });
  }, [value]);
  // Wait until the target tab is visible and the target-selection dialog has released focus.
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      const view = editor.current;
      if (!view) return;
      const from = Math.min(focus.from, view.state.doc.length);
      const to = Math.min(focus.to, view.state.doc.length);
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      });
      view.focus();
      focused.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);
  /** Wrap selected source text so toolbar formatting remains ordinary editable Markdown. */
  function wrap(before: string, after = "") {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    view.dispatch({
      changes: { from, to, insert: before + selected + after },
      selection: { anchor: from + before.length, head: to + before.length },
    });
    view.focus();
  }
  return (
    <>
      <div
        className="editor-toolbar"
        role="toolbar"
        aria-label="Markdown formatting"
      >
        <div className="editor-format-actions">
          <IconButton label="Heading 2" onClick={() => wrap("## ")}>
            <IconH2 size={16} />
          </IconButton>
          <IconButton label="Bold" onClick={() => wrap("**", "**")}>
            <IconBold size={16} />
          </IconButton>
          <IconButton label="Italic" onClick={() => wrap("*", "*")}>
            <IconItalic size={16} />
          </IconButton>
          <Separator orientation="vertical" className="toolbar-divider" />
          <IconButton label="Quote" onClick={() => wrap("> ")}>
            <IconQuote size={16} />
          </IconButton>
          <IconButton label="List" onClick={() => wrap("- ")}>
            <IconList size={16} />
          </IconButton>
          <IconButton label="Link" onClick={() => wrap("[", "](https://)")}>
            <IconLink size={16} />
          </IconButton>
          <IconButton label="Inline code" onClick={() => wrap("`", "`")}>
            <IconCode size={16} />
          </IconButton>
          <Separator orientation="vertical" className="toolbar-divider" />
          <IconButton
            label="Undo"
            onClick={() => {
              if (editor.current) {
                undo(editor.current);
                editor.current.focus();
              }
            }}
          >
            <IconArrowBackUp size={16} />
          </IconButton>
          <IconButton
            label="Redo"
            onClick={() => {
              if (editor.current) {
                redo(editor.current);
                editor.current.focus();
              }
            }}
          >
            <IconArrowForwardUp size={16} />
          </IconButton>
        </div>
        {toolbarActions && (
          <div className="editor-note-actions">{toolbarActions}</div>
        )}
      </div>
      <div className="markdown-editor">
        {documentHeading}
        <div className="markdown-body" ref={container} />
      </div>
    </>
  );
}
