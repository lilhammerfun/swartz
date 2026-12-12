"use client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { NativeSelectOption } from "@/components/ui/native-select";
import { Alert } from "@/components/ui/alert";
import { NoteSkeleton } from "@/components/LoadingViews";
/** Editor views subscribe to persistent drafts; switching or closing tabs does not own autosave. */
import { useEffect, useSyncExternalStore, useState } from "react";
import Link from "next/link";
import { notesHref } from "@/features/workspace/navigation";
import { api, ApiError, errorText } from "@/lib/api";
import type { Note, Folder } from "@/lib/types";
import { notes } from "./note-store";
import MarkdownEditor from "./MarkdownEditor";
import { useConfirmation } from "@/components/ui/controls";
import { IconDots } from "@tabler/icons-react";
/** Edit a saved note while the shared draft store owns autosave beyond this tab's lifetime. */
export default function NotePane({
  id,
  folders,
  onChanged,
  onOpen,
  focus,
  onFocused,
  primary = false,
}: {
  id: string;
  primary?: boolean;
  folders: Folder[];
  onChanged: () => void;
  onOpen: (note: Note) => void;
  focus?: { from: number; to: number };
  onFocused?: () => void;
}) {
  const draft = useSyncExternalStore(
    notes.subscribe,
    () => notes.get(id),
    () => undefined,
  );
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const confirmation = useConfirmation();
  useEffect(() => {
    let alive = true;
    setError("");
    setUnavailable(false);
    if (!notes.get(id))
      api<Note>(`/notes/${id}`)
        .then((note) => notes.seed(note))
        .catch((e) => {
          if (alive) {
            setError(errorText(e));
            setUnavailable(e instanceof ApiError && e.status === 404);
          }
        });
    return () => {
      alive = false;
    };
  }, [id, readAttempt]);
  useEffect(() => {
    if (draft?.status === "saved") onChanged();
  }, [draft?.savedRevision, id]);
  /** Reload is explicit because replacing a conflicting draft would otherwise lose the user's writing. */
  function reload() {
    confirmation.confirm({
      title: "Replace draft with saved version?",
      description:
        "This replaces your current draft. Copy it or save a separate note first if you want to keep it.",
      label: "Replace draft",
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
          title: `${draft.note.title} (copy)`,
        }),
      });
      notes.seed(note);
      onOpen(note);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  if (!draft)
    return error ? (
      <Alert variant="destructive" className="error-bar">
        {unavailable
          ? "This note no longer exists or is not accessible."
          : `Unable to load note: ${error}`}
        {primary && (
          <Button asChild>
            <Link href={notesHref()} scroll={false}>
              Notes
            </Link>
          </Button>
        )}
        {!unavailable && (
          <Button
            variant="ghost"
            onClick={() => setReadAttempt((value) => value + 1)}
          >
            Reload
          </Button>
        )}
      </Alert>
    ) : (
      <NoteSkeleton />
    );
  return (
    <section className="note-pane">
      <span className="sr-only" role="status">
        {
          {
            saved: "Saved",
            saving: "Saving",
            pending: "Unsaved",
            error: "Save failed",
            conflict: "Version conflict",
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
                Copy draft
              </Button>
              <Button variant="ghost" onClick={() => void saveCopy()}>
                Save a copy
              </Button>
              <Button variant="ghost" onClick={() => void reload()}>
                Load saved version
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => void notes.flush(id)}>
              Retry save
            </Button>
          )}
        </Alert>
      )}
      <MarkdownEditor
        focus={focus}
        onFocused={onFocused}
        documentHeading={
          <div
            role="heading"
            aria-level={primary ? 1 : 2}
            aria-label={draft.note.title || "Untitled note"}
          >
            <Input
              className="note-document-title"
              aria-label="Note title"
              value={draft.note.title}
              placeholder="Untitled note"
              onChange={(event) =>
                notes.edit(id, { title: event.target.value })
              }
            />
          </div>
        }
        toolbarActions={
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Note settings"
              >
                <IconDots size={16} />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label="Note settings"
              className="note-settings"
            >
              <Label htmlFor={`note-folder-${id}`}>Notebook</Label>
              <NativeSelect
                id={`note-folder-${id}`}
                value={draft.note.folderId ?? ""}
                onChange={(event) =>
                  notes.edit(id, { folderId: event.target.value || null })
                }
              >
                <NativeSelectOption value="">Unfiled</NativeSelectOption>
                {folders.map((folder) => (
                  <NativeSelectOption key={folder.id} value={folder.id}>
                    {folder.title}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </PopoverContent>
          </Popover>
        }
        value={draft.note.markdown}
        onChange={(markdown) => notes.edit(id, { markdown })}
        onSave={() => void notes.flush(id)}
      />
      {confirmation.dialog}
    </section>
  );
}
