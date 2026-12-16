"use client";
/** CodeMirror keeps Markdown as the document; inactive syntax is styled in place for reading. */
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { IconX } from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import type { Note } from "@/lib/types";
import { EditorToolbar } from "./editor/EditorToolbar";
import { ImageDialog } from "./editor/ImageDialog";
import {
  imageData,
  imageEditor,
  placeImage,
  type SelectedImage,
  type NoteImage,
} from "./editor/images";
import { formatKeys } from "./editor/commands";
import { blockPreview } from "./editor/blocks";
import { liveMarkdown } from "./editor/preview";
import { IconButton } from "@/components/ui/controls";
import { Annotation, EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import type { Insertion } from "./note-store";
const DrawingDialog = dynamic(() => import("./editor/DrawingDialog"), {
  ssr: false,
});
const externalReplacement = Annotation.define<boolean>();

/** Mount one editor per note view and update content only when an external replacement is requested. */
export default function MarkdownEditor({
  note,
  onChange,
  onSave,
  documentHeading,
  focus,
  onFocused,
}: {
  note: Note;
  onChange: (value: string) => void;
  onSave: () => void;
  documentHeading?: ReactNode;
  focus?: Insertion;
  onFocused?: () => void;
}) {
  const { t: tr } = useTranslation();

  const value = note.markdown;
  const latestNote = useRef(note);
  latestNote.current = note;
  const [expanded, setExpanded] = useState(false);
  const [editingCell, setEditingCell] = useState(false);
  const [image, setImage] = useState<SelectedImage>();
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const save = useRef(onSave);
  save.current = onSave;
  const focused = useRef(onFocused);
  focused.current = onFocused;
  /** Do not let a slow file read overwrite typing that followed a paste or picker action. */
  async function insertImage(file: File) {
    const view = editor.current;
    if (!view) return;
    const { doc, selection } = view.state;
    try {
      const src = await imageData(file);
      if (view !== editor.current) return;
      if (doc !== view.state.doc)
        throw new Error(tr("The note changed. Insert the image again."));
      placeImage(
        view,
        latestNote.current,
        { src, alt: file.name.replace(/\.[^.]+$/, "") },
        selection.main,
      );
      view.focus();
      setError("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr("Unable to insert the image."),
      );
    }
  }
  useEffect(() => {
    if (!container.current) return;
    const view = new EditorView({
      parent: container.current,
      state: EditorState.create({
        // Recreate the pre-insertion text even when this tab was previously closed.
        doc: focus?.before ?? value,
        extensions: [
          markdown({ base: markdownLanguage }),
          history(),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                save.current();
                return true;
              },
            },
            ...formatKeys,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          imageEditor.of(setImage),
          blockPreview,
          EditorView.domEventHandlers({
            paste(event) {
              const file = event.clipboardData?.files[0];
              if (!file?.type.startsWith("image/")) return false;
              event.preventDefault();
              void insertImage(file);
              return true;
            },
          }),
          EditorView.lineWrapping,
          placeholder(tr("Start writing or paste something from a chat…")),
          liveMarkdown,
          EditorView.contentAttributes.of({ "aria-label": tr("Note content") }),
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
    // Keep both sides of a middle insertion and isolate it as one undoable edit.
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
  useEffect(() => {
    if (!expanded) return;
    /** Escape dismisses an open popup before it leaves the expanded editor. */
    function exit(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"],[role="menu"]')
      )
        setExpanded(false);
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [expanded]);
  /** Replace one preview or insert the new drawing at the saved CodeMirror selection. */
  function applyImage(next: NoteImage) {
    const view = editor.current;
    if (!view) return;
    if (image && image.doc !== view.state.doc)
      throw new Error(tr("The note changed. Reopen the image to edit it."));
    placeImage(view, note, next, image ?? view.state.selection.main, !!image);
    setDrawing(false);
    setImage(undefined);
    setError("");
  }
  /** Export the current unsaved draft on the device, without changing its saved revision. */
  async function download(type: "md" | "docx") {
    try {
      const blob =
        type === "md"
          ? new Blob([value], { type: "text/markdown;charset=utf-8" })
          : await (
              await import("./editor/word")
            ).wordDocument(value, note.title);
      const anchor = document.createElement("a");
      const url = URL.createObjectURL(blob);
      anchor.href = url;
      anchor.download =
        (note.title.trim() || tr("Untitled note")).replace(
          /[\\/:*?"<>|]/g,
          "_",
        ) +
        "." +
        type;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setError("");
    } catch {
      setError(tr("Unable to download this note. Try again."));
    }
  }
  return (
    <>
      <EditorToolbar
        editor={editor}
        editingCell={editingCell}
        expanded={expanded}
        onExpand={() => setExpanded(!expanded)}
        onImage={insertImage}
        onDraw={() => setDrawing(true)}
        onDownload={download}
      />
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
          <IconButton label={tr("Dismiss")} onClick={() => setError("")}>
            <IconX />
          </IconButton>
        </Alert>
      )}
      <div className="markdown-editor">
        {documentHeading}
        <div
          className="markdown-body"
          ref={container}
          onFocusCapture={(event) =>
            setEditingCell(event.target instanceof HTMLTextAreaElement)
          }
          onBlurCapture={() => setEditingCell(false)}
        />
      </div>
      {drawing ? (
        <DrawingDialog
          image={image}
          onApply={applyImage}
          onClose={() => {
            setDrawing(false);
            setImage(undefined);
          }}
        />
      ) : (
        image && (
          <ImageDialog
            image={image}
            onApply={applyImage}
            onDraw={() => setDrawing(true)}
            onClose={() => setImage(undefined)}
          />
        )
      )}
    </>
  );
}
