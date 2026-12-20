"use client";
/** Read and edit one note through the same live, autosaved Markdown draft. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconPencil } from "@tabler/icons-react";
import RenameDialog from "@/components/RenameDialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { SupportTabActions } from "@/features/workspace/SupportPane";
import { checkImageSize } from "./editor/images";
import { Alert } from "@/components/ui/alert";
import { NoteSkeleton } from "@/components/LoadingViews";
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useSyncExternalStore,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import MessageText from "@/features/chat/MessageText";
import { api, ApiError, errorText } from "@/lib/api";
import type { Note } from "@/lib/types";
import { notes, type Insertion } from "./note-store";
import MarkdownEditor from "./MarkdownEditor";
import { useConfirmation } from "@/components/ui/controls";
/** The main document and its editor can mount together. Share the initial
 * request and leave all subsequent edits and conflict resolution to the store. */
export default function NotePane(
  props: { id: string } & (
    | { readOnly: true }
    | {
        readOnly?: false;
        /** Workspace navigation commands for the active note tab. */
        children: ReactNode;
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
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState("");
  const confirmation = useConfirmation();
  useEffect(() => {
    if (!props.readOnly && draft?.status === "saved") props.onChanged();
  }, [draft?.note.version, id]);
  const actions = !props.readOnly && (
    <SupportTabActions>
      {draft && (
        <DropdownMenuItem onSelect={() => setRenaming(true)}>
          <IconPencil size={15} />
          {tr("Rename note")}
        </DropdownMenuItem>
      )}
      {props.children}
    </SupportTabActions>
  );
  if (!draft) {
    if (!read.error)
      return (
        <>
          {actions}
          <NoteSkeleton readOnly={props.readOnly} />
        </>
      );
    const unavailable =
      read.error instanceof ApiError && read.error.status === 404;
    return (
      <>
        {actions}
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
      </>
    );
  }
  if (props.readOnly) return <NoteReader note={draft.note} />;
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
    const blob =
      type === "md"
        ? new Blob([note.markdown], { type: "text/markdown;charset=utf-8" })
        : await (
            await import("./editor/word")
          ).wordDocument(note.markdown, note.title);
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
  return (
    <section className="note-pane">
      {actions}
      {renaming && (
        <RenameDialog
          heading={tr("Rename note")}
          label={tr("Note name")}
          initialName={note.title}
          onClose={() => setRenaming(false)}
          onSave={async (title) => {
            if (title !== note.title) await notes.flush(id, { title });
            setRenaming(false);
          }}
        />
      )}
      <span className="sr-only" role="status">
        {
          {
            saved: tr("Saved"),
            saving: tr("Saving"),
            pending: tr("Unsaved"),
            error: tr("Save failed"),
            conflict: tr("Version conflict"),
          }[draft.status]
        }
      </span>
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
        focus={focus}
        onFocused={onFocused}
        value={note.markdown}
        onDownload={download}
        validateImage={(markdown) => checkImageSize(note, markdown)}
        onChange={(markdown) => notes.edit(id, { markdown })}
        onSave={() => void notes.flush(id)}
      />
      {confirmation.dialog}
    </section>
  );
}

/** Defer rich rendering so typing in the adjacent editor stays responsive. */
function NoteReader({ note }: { note: Note }) {
  const { t: tr } = useTranslation();
  const markdown = useDeferredValue(note.markdown);
  return (
    <div className="book-scroll">
      <article className="book-page book-prose">
        <h2>{note.title || tr("Untitled note")}</h2>
        {markdown.trim() ? (
          <MessageText>{markdown}</MessageText>
        ) : (
          <p className="text-muted-foreground">{tr("This note is empty.")}</p>
        )}
      </article>
    </div>
  );
}
