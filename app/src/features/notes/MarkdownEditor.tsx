"use client";
/** CodeMirror keeps Markdown as the document; inactive syntax is styled in place for reading. */
import { useTranslation } from "react-i18next";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefCallback,
} from "react";
import dynamic from "next/dynamic";
import { IconFeather, IconX } from "@tabler/icons-react";
import { FavoriteAction } from "@/features/workspace/Favorites";
import DocumentHeading from "@/components/DocumentHeading";
import { markdownClass } from "@/lib/markdown-typography";
import { Alert } from "@/components/ui/alert";
import { SelectionToolbar } from "@/features/chat/SelectionToolbar";
import { ShareButton } from "@/features/community/ShareButton";
import { EditorToolbar } from "./editor/EditorToolbar";
import { ImageDialog } from "./editor/ImageDialog";
import {
  imageData,
  imageEditor,
  imageMarkup,
  placeImage,
  type SelectedImage,
  type NoteImage,
} from "./editor/images";
import {
  besideBlock,
  blockAt,
  formatKeys,
  insertBlock,
  tableSeparation,
} from "./editor/commands";
import {
  blockPreview,
  expandDiagram,
  type DiagramPreview,
} from "./editor/blocks";
import { liveMarkdown, outline } from "./editor/preview";
import { pastedBlock } from "./editor/paste";
import { noteMarkdown } from "./editor/markdown";
import { pasteLink } from "./editor/links";
import { Dialog, IconButton } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { Annotation, EditorState } from "@codemirror/state";
import { forceParsing, syntaxTreeAvailable } from "@codemirror/language";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
} from "@codemirror/commands";
import type { Insertion } from "./note-store";
import type { DocumentExcerpt } from "@/lib/types";
import { editorExcerpt } from "./editor/excerpt";
import { cellSource } from "./editor/table";
const DrawingDialog = dynamic(() => import("./editor/DrawingDialog"), {
  ssr: false,
});
const externalReplacement = Annotation.define<boolean>();

/** The file name lives above Markdown so it never changes source offsets or undo history. */
type EditorHeading = {
  /** Stable note identity for Library shortcuts. */
  id: string;
  /** Current name in the same draft as the body. */
  title: string;
  /** Link back to the collection, including its search filter. */
  libraryHref: string;
  /** Localized persistence status shared with the editor. */
  status: string;
  /** Queue a nonempty name in the existing autosave stream. */
  onRename: (title: string) => void;
};

/** Preserve untrimmed input while typing. Only a single-line, nonempty name reaches
 * the note API. Enter leaves the name and starts writing at the top of the body. */
function NoteTitle({
  heading,
  onEnter,
  onSave,
}: {
  heading: EditorHeading;
  onEnter: () => void;
  onSave: () => void;
}) {
  const { t: tr } = useTranslation();
  const [input, setInput] = useState<string>();
  const untitled = tr("Untitled note");
  return (
    <textarea
      rows={1}
      aria-label={tr("Note name")}
      placeholder={untitled}
      value={input ?? heading.title}
      onFocus={(event) => {
        if (event.currentTarget.value === untitled)
          event.currentTarget.select();
      }}
      onChange={(event) => {
        const value = event.currentTarget.value.replace(/[\r\n]+/g, " ");
        setInput(value);
        const title = value.trim() || untitled;
        if (title !== heading.title) heading.onRename(title);
      }}
      onBlur={() => {
        setInput(undefined);
        onSave();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          onEnter();
        } else if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault();
          onSave();
        }
      }}
    />
  );
}

/** Mount one editor per note view and update content only when an external replacement is requested. */
export default function MarkdownEditor({
  heading,
  value,
  onChange,
  onSave,
  onQuote,
  onFollowUp,
  busy = false,
  scrollRef,
  onDownload,
  validateImage,
  focus,
  onFocused,
}: {
  /** A standalone document owns its title. A support tab supplies its own name. */
  heading?: EditorHeading;
  /** Only the authored Markdown belongs to the editing surface. */
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  /** Side tabs insert the original Markdown into the open conversation. */
  onQuote?: (markdown: string) => void;
  /** The standalone note opens a new conversation anchored to its saved revision. */
  onFollowUp?: (excerpt: DocumentExcerpt) => void;
  /** Wait for autosave before using source offsets from an edited note. */
  busy?: boolean;
  /** The workspace restores this scroll container once CodeMirror is mounted. */
  scrollRef?: RefCallback<HTMLDivElement>;
  /** The host owns file naming and export. */
  onDownload: (type: "md" | "docx") => Promise<void>;
  /** Check the proposed text against the host's upload limit before insertion. */
  validateImage: (markdown: string) => void;
  focus?: Insertion;
  onFocused?: () => void;
}) {
  const { t: tr } = useTranslation();

  const checkImage = useRef(validateImage);
  checkImage.current = validateImage;
  const [selection, setSelection] = useState<{
    /** Active browser range for the floating toolbar, including editable table cells. */
    range: Range;
    /** Source Markdown, including formatting hidden by live preview. */
    markdown: string;
    /** UTF-16 start and exclusive end in the parent editor, including for table cells. */
    from: number;
    to: number;
  }>();
  const [diagram, setDiagram] = useState<DiagramPreview>();
  const [navigation, setNavigation] = useState<{
    /** Parsed headings cached while the outline is open. */
    entries: ReturnType<typeof outline>;
    /** Source position at the caret or the top of the viewport. */
    position: number;
  } | null>(null);
  const activeHeading = navigation?.entries.findLast(
    (entry) => entry.from <= navigation.position,
  );
  const activeOutlineButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeOutlineButton.current?.scrollIntoView({ block: "nearest" });
  }, [activeHeading?.from]);
  const [editingCell, setEditingCell] = useState(false);
  const [image, setImage] = useState<SelectedImage>();
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const save = useRef(onSave);
  save.current = onSave;
  const focused = useRef(onFocused);
  focused.current = onFocused;
  /** Keep ordinary line clicks native. Below the last line, use the same
   * paragraph target whether the table is rendered or open as Markdown. */
  function focusEnd(event: MouseEvent<HTMLDivElement>) {
    const view = editor.current;
    if (!view || event.button !== 0 || event.shiftKey || event.detail > 1)
      return;
    const content = view.contentDOM;
    const last = content.lastElementChild;
    if (
      !last ||
      (event.target !== content && event.target !== event.currentTarget)
    )
      return;
    if (event.clientY < last.getBoundingClientRect().bottom) return;
    event.preventDefault();
    const end = view.state.doc.length;
    if (
      blockAt(view.state, end) ||
      last.matches(".md-block") ||
      last.querySelector(".md-block")
    )
      besideBlock(end, false)(view);
    else view.dispatch({ selection: { anchor: end } });
    view.focus();
  }
  /** Do not let a slow file read overwrite typing that followed a paste or picker action. */
  async function insertImage(file: File, target = editor.current) {
    const view = editor.current;
    if (!view || !target) return;
    const { doc, selection } = target.state;
    try {
      const src = await imageData(file);
      if (view !== editor.current) return;
      if (doc !== target.state.doc || !target.dom.isConnected)
        throw new Error(tr("The note changed. Insert the image again."));
      const next = { src, alt: file.name.replace(/\.[^.]+$/, "") };
      if (target === view) {
        placeImage(view, checkImage.current, next, selection.main);
      } else {
        const insert = imageMarkup(next);
        checkImage.current(view.state.doc.toString() + insert);
        const { from, to } = selection.main;
        target.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          userEvent: "input.paste",
        });
      }
      target.focus();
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
          noteMarkdown,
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
          imageEditor.of((selected, change) => {
            if (!change) return setImage(selected);
            try {
              placeImage(
                view,
                checkImage.current,
                { ...selected, ...change },
                selected,
                true,
              );
              setError("");
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : tr("Unable to update the image."),
              );
            }
          }),
          expandDiagram.of(setDiagram),
          blockPreview,
          tableSeparation,
          EditorView.lineWrapping,
          placeholder(tr("Start writing or paste something from a chat…")),
          liveMarkdown,
          EditorView.contentAttributes.of({ "aria-label": tr("Note content") }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              const { state, docChanged } = update;
              if (docChanged) setSelection(undefined);
              setNavigation(
                (current) =>
                  current && {
                    entries: docChanged ? outline(state) : current.entries,
                    position: state.selection.main.head,
                  },
              );
            }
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
    // A blank standalone note is ready for typing. Opening a side tab or
    // restoring a selection must not steal focus from an active composer.
    if (heading && !value && !focus && document.activeElement === document.body)
      view.focus();
    // Embedded images can exceed the initial parse budget on their own.
    // Complete the visible preview before painting a line of base64 text.
    if (!syntaxTreeAvailable(view.state, view.viewport.to))
      forceParsing(view, view.viewport.to, 25);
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
  /** Replace one preview or insert the new drawing at the saved CodeMirror selection. */
  function applyImage(next: NoteImage) {
    const view = editor.current;
    if (!view) return;
    if (image && image.doc !== view.state.doc)
      throw new Error(tr("The note changed. Reopen the image to edit it."));
    placeImage(
      view,
      checkImage.current,
      next,
      image ?? view.state.selection.main,
      !!image,
    );
    setDrawing(false);
    setImage(undefined);
    setError("");
  }
  /** Export the current unsaved draft on the device, without changing its saved revision. */
  async function download(type: "md" | "docx") {
    try {
      await onDownload(type);
      setError("");
    } catch {
      setError(tr("Unable to download this note. Try again."));
    }
  }
  useEffect(() => {
    if (scroller.current && scrollRef) return scrollRef(scroller.current);
  }, [scrollRef]);
  const canQuote = !!onQuote || !!onFollowUp;
  useEffect(() => {
    if (!canQuote) return;
    /** Use the focused CodeMirror instance. A table cell owns its own selection. */
    function readSelection() {
      const native = window.getSelection();
      const range = native?.rangeCount ? native.getRangeAt(0) : null;
      if (
        !range ||
        range.collapsed ||
        !container.current?.contains(range.commonAncestorContainer)
      ) {
        setSelection(undefined);
        return;
      }
      const node = range.startContainer;
      const view = EditorView.findFromDOM(
        node instanceof HTMLElement ? node : node.parentElement!,
      );
      const parent = editor.current;
      if (
        !parent ||
        !view ||
        !view.contentDOM.contains(range.commonAncestorContainer)
      ) {
        setSelection(undefined);
        return;
      }
      let from = view.posAtDOM(range.startContainer, range.startOffset);
      let to = view.posAtDOM(range.endContainer, range.endOffset);
      const markdown = view.state.sliceDoc(from, to);
      if (view !== parent) {
        // The nested editor decodes escaped pipes and line breaks. Resolve the
        // table's current position since edits above it can move the widget.
        const block = view.dom.closest<HTMLElement>(".md-block");
        const cell = view.dom.closest<HTMLElement>("[data-cell-offset]");
        if (!block || !cell) return setSelection(undefined);
        const base = parent.posAtDOM(block) + Number(cell.dataset.cellOffset);
        from = base + cellSource(view.state.sliceDoc(0, from)).length;
        to = base + cellSource(view.state.sliceDoc(0, to)).length;
      }
      setSelection(markdown.trim() ? { range, markdown, from, to } : undefined);
    }
    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, [canQuote]);
  return (
    <>
      {canQuote && selection && (
        <SelectionToolbar
          label={tr("Selected passage actions")}
          share
          value={{ kind: "text", ...selection }}
          onClear={() => setSelection(undefined)}
          onFollowUp={() => {
            if (onQuote) onQuote(selection.markdown);
            else if (onFollowUp && editor.current) {
              const excerpt = editorExcerpt(
                editor.current.state,
                selection.from,
                selection.to,
              );
              if (excerpt) onFollowUp(excerpt);
              else setError(tr("Select text in the note to follow up."));
            }
            setSelection(undefined);
          }}
          followUpLabel={onQuote ? tr("Quote in chat") : undefined}
          busy={busy}
        />
      )}
      <EditorToolbar
        editor={editor}
        editingCell={editingCell}
        outlineOpen={navigation !== null}
        onOutline={() => {
          const view = editor.current;
          if (!view) return;
          setNavigation(
            navigation
              ? null
              : {
                  position: view.state.selection.main.head,
                  entries: outline(view.state),
                },
          );
        }}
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
      <div className="note-editor-layout">
        {/* Measure the editor after the outline takes its space, before the scrollbar. */}
        <div className="@container flex min-w-0 flex-1">
          <div
            className={markdownClass("markdown-editor", value)}
            data-selection-viewport=""
            ref={scroller}
            onMouseDownCapture={focusEnd}
            onScroll={(event) => {
              const view = editor.current;
              if (navigation && view) {
                const y = Math.max(
                  0,
                  event.currentTarget.getBoundingClientRect().top -
                    view.documentTop +
                    8,
                );
                const position = view.lineBlockAtHeight(y).from;
                setNavigation((current) =>
                  current && current.position !== position
                    ? { ...current, position }
                    : current,
                );
              }
            }}
          >
            {heading && (
              <DocumentHeading
                icon={IconFeather}
                actions={
                  <>
                    <FavoriteAction
                      target={{ noteId: heading.id }}
                      title={heading.title}
                    />
                    <ShareButton title={heading.title} markdown={value} />
                  </>
                }
                title={
                  <NoteTitle
                    heading={heading}
                    onSave={onSave}
                    onEnter={() => {
                      const view = editor.current;
                      if (!view) return;
                      view.dispatch({ selection: { anchor: 0 } });
                      view.focus();
                    }}
                  />
                }
                ancestors={[{ label: tr("Notes"), href: heading.libraryHref }]}
              >
                <span role="status">{heading.status}</span>
              </DocumentHeading>
            )}
            <div
              className="markdown-body"
              ref={container}
              onPasteCapture={(event) => {
                const target = EditorView.findFromDOM(
                  event.target as HTMLElement,
                );
                if (!target) return;
                const file = Array.from(event.clipboardData.files).find(
                  (file) => file.type.startsWith("image/"),
                );
                const block =
                  target === editor.current &&
                  pastedBlock(target.state, event.clipboardData);
                if (!block && !file && !pasteLink(target, event.clipboardData))
                  return;
                event.preventDefault();
                event.stopPropagation();
                if (block) insertBlock(block)(target);
                else if (file) void insertImage(file, target);
              }}
              onFocusCapture={(event) =>
                setEditingCell(!!event.target.closest(".md-cell-input"))
              }
              onBlurCapture={() => setEditingCell(false)}
            />
          </div>
        </div>
        {navigation && (
          <nav aria-label={tr("Document outline")} className="note-outline">
            <div className="flex items-center justify-between pl-2">
              <strong>{tr("Outline")}</strong>
              <IconButton
                label={tr("Close outline")}
                onClick={() => setNavigation(null)}
              >
                <IconX />
              </IconButton>
            </div>
            {navigation.entries.length ? (
              navigation.entries.map(({ from, title, level }) => (
                <Button
                  key={from}
                  ref={
                    activeHeading?.from === from
                      ? activeOutlineButton
                      : undefined
                  }
                  variant="ghost"
                  title={title}
                  aria-current={
                    activeHeading?.from === from ? "location" : undefined
                  }
                  className={"md-h" + level + " w-full justify-start"}
                  style={{ paddingInlineStart: 8 * level }}
                  onClick={(event) => {
                    const view = editor.current;
                    if (!view) return;
                    if (
                      getComputedStyle(event.currentTarget.parentElement!)
                        .position === "absolute"
                    )
                      setNavigation(null);
                    view.dispatch({
                      selection: { anchor: from },
                      effects: EditorView.scrollIntoView(from, {
                        y: "start",
                        yMargin: 8,
                      }),
                    });
                    view.focus();
                  }}
                >
                  <span className="truncate">{title}</span>
                </Button>
              ))
            ) : (
              <p className="p-2 text-sm text-muted-foreground">
                {tr("No headings")}
              </p>
            )}
          </nav>
        )}
      </div>
      {diagram && (
        <Dialog
          title={tr("Mermaid diagram")}
          className="note-diagram"
          onClose={() => setDiagram(undefined)}
        >
          <div
            className="flex flex-col overflow-auto bg-background"
            tabIndex={0}
          >
            <img
              src={diagram.src}
              width={diagram.width}
              alt={tr("Mermaid diagram")}
              className="m-auto max-w-none shrink-0"
            />
          </div>
        </Dialog>
      )}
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
