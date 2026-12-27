"use client";
/** Edit one autosaved Markdown draft. A chat may also show its quoted source. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { checkImageSize, portableMarkdown } from "./editor/images";
import { Alert } from "@/components/ui/alert";
import { NoteSkeleton } from "@/components/LoadingViews";
import DocumentHeading from "@/components/DocumentHeading";
import { IconFeather } from "@tabler/icons-react";
import {
  type RefCallback,
  useDeferredValue,
  useEffect,
  useSyncExternalStore,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import DocumentBody from "@/features/chat/DocumentBody";
import { api, ApiError, errorText } from "@/lib/api";
import type { DocumentExcerpt, Note } from "@/lib/types";
import { notes, type Insertion } from "./note-store";
import MarkdownEditor from "./MarkdownEditor";
import { useConfirmation } from "@/components/ui/controls";
/** The note page and side tabs share one draft across navigation. Only a chat's
 * original quotation needs the read-only rendering for its saved text offsets. */
export default function NotePane(
  props: { id: string } & (
    | {
        readOnly: true;
        onFollowUp: (value: DocumentExcerpt) => void;
        origin: DocumentExcerpt & { version: number };
      }
    | {
        readOnly?: false;
        /** Return to the original filtered list. Chat tabs already identify their note. */
        libraryHref?: string;
        /** Restore the standalone editor when returning from another page. */
        scrollRef?: RefCallback<HTMLDivElement>;
        /** Start a source-linked session from the standalone editor. */
        onFollowUp?: (value: DocumentExcerpt) => void;
        /** Prevent sending an excerpt before its version is saved. */
        busy?: boolean;
        /** A note beside a chat inserts the selected Markdown into that chat. */
        onQuote?: (markdown: string) => void;
        onChanged: () => void;
        onOpen: (note: Note) => void;
        focus?: Insertion;
        onFocused?: () => void;
      }
  ),
) {
  const { id } = props;
  const { t: tr } = useTranslation();
  const draft = useSyncExternalStore(
    notes.subscribe,
    () => notes.get(id),
    () => undefined,
  );
  const read = useQuery({
    queryKey: ["note", id],
    enabled: !draft,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const note = await api<Note>(`/notes/${id}`, { signal });
      notes.seed(note);
      return note.id;
    },
  });
  const [error, setError] = useState("");
  const confirmation = useConfirmation();
  // The workspace refreshes summaries after opens and library actions. Inline
  // title and body edits refresh the list once the server acknowledges them.
  useEffect(() => {
    if (!props.readOnly && draft?.savedRevision && draft.status === "saved")
      props.onChanged();
  }, [draft?.savedRevision, id]);
  if (!draft) {
    if (!read.error)
      return (
        <NoteSkeleton
          readOnly={props.readOnly}
          standalone={!props.readOnly && !!props.libraryHref}
        />
      );
    const unavailable =
      read.error instanceof ApiError && read.error.status === 404;
    return (
      <div className="book-page">
        {!props.readOnly && props.libraryHref && (
          <DocumentHeading
            title={tr("Note")}
            icon={IconFeather}
            ancestors={[{ label: tr("Notes"), href: props.libraryHref }]}
          />
        )}
        <Alert variant="destructive" className="error-bar">
          {unavailable
            ? tr("This note no longer exists or is not accessible.")
            : tr("Unable to load note: {{error}}", {
                error: errorText(read.error),
              })}
          {!unavailable && (
            <Button variant="ghost" onClick={() => void read.refetch()}>
              {tr("Reload")}
            </Button>
          )}
        </Alert>
      </div>
    );
  }
  if (props.readOnly)
    return (
      <NoteSource
        note={draft.note}
        onFollowUp={props.onFollowUp}
        origin={props.origin}
      />
    );
  const { onOpen, onChanged, focus, onFocused } = props;
  /** Reload is explicit because replacing a conflicting draft would otherwise lose the user's writing. */
  function reload() {
    confirmation.confirm({
      title: tr("Replace draft with saved version?"),
      description: tr(
        "This replaces your current draft. Copy it or save a separate note first if you want to keep it.",
      ),
      label: tr("Replace draft"),
      action: async () => {
        notes.reload(await api<Note>(`/notes/${id}`));
        onChanged();
      },
    });
  }
  /** Preserve a conflicting draft as an independent new note. */
  async function saveCopy() {
    if (!draft) return;
    try {
      const note = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({
          ...draft.note,
          title: tr("{{title}} (copy)", { title: draft.note.title }),
        }),
      });
      notes.seed(note);
      onOpen(note);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const note = draft.note;
  /** Use the latest local draft for both formats. Its name identifies the download. */
  async function download(type: "md" | "docx") {
    const markdown = await portableMarkdown(note.markdown);
    const blob =
      type === "md"
        ? new Blob([markdown], { type: "text/markdown;charset=utf-8" })
        : await (
            await import("./editor/word")
          ).wordDocument(markdown, note.title);
    const anchor = document.createElement("a");
    const url = URL.createObjectURL(blob);
    anchor.href = url;
    anchor.download =
      (note.title.trim() || tr("Untitled note")).replace(/[\\/:*?"<>|]/g, "_") +
      "." +
      type;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const status = {
    saved: tr("Saved"),
    saving: tr("Saving"),
    pending: tr("Unsaved"),
    error: tr("Save failed"),
    conflict: tr("Version conflict"),
  }[draft.status];
  return (
    <section className="note-pane">
      {!props.libraryHref && (
        <span className="sr-only" role="status">
          {status}
        </span>
      )}
      {(draft.error || error) && (
        <Alert variant="destructive" className="error-bar">
          {draft.error || error}
          {draft.status === "conflict" ? (
            <>
              <Button
                variant="ghost"
                onClick={() =>
                  void navigator.clipboard.writeText(draft.note.markdown)
                }
              >
                {tr("Copy draft")}
              </Button>
              <Button variant="ghost" onClick={() => void saveCopy()}>
                {tr("Save a copy")}
              </Button>
              <Button variant="ghost" onClick={() => void reload()}>
                {tr("Load saved version")}
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => void notes.flush(id)}>
              {tr("Retry save")}
            </Button>
          )}
        </Alert>
      )}
      <MarkdownEditor
        heading={
          props.libraryHref
            ? {
                id,
                title: note.title,
                libraryHref: props.libraryHref,
                status,
                onRename: (title) => notes.edit(id, { title }),
              }
            : undefined
        }
        focus={focus}
        onFocused={onFocused}
        value={note.markdown}
        scrollRef={props.scrollRef}
        onFollowUp={props.onFollowUp}
        busy={props.busy}
        onQuote={props.onQuote}
        onDownload={download}
        validateImage={(markdown) => checkImageSize(note, markdown)}
        onChange={(markdown) => notes.edit(id, { markdown })}
        onSave={() => void notes.flush(id)}
      />
      {confirmation.dialog}
    </section>
  );
}

/** Highlight the chat's original excerpt only while the saved version still matches. */
function NoteSource({
  note,
  onFollowUp,
  origin,
}: {
  note: Note;
  onFollowUp: (value: DocumentExcerpt) => void;
  origin: DocumentExcerpt & { version: number };
}) {
  const { t: tr } = useTranslation();
  const markdown = useDeferredValue(note.markdown);
  return (
    <div className="book-scroll" data-selection-viewport="">
      <article className="book-page">
        {markdown.trim() ? (
          <DocumentBody
            note
            markdown={markdown}
            origin={
              origin.version === note.version
                ? { ...origin, occurrence: 0 }
                : undefined
            }
            quoteInChat
            onFollowUp={onFollowUp}
            busy={markdown !== note.markdown}
          />
        ) : (
          <p className="text-muted-foreground">{tr("This note is empty.")}</p>
        )}
      </article>
    </div>
  );
}
