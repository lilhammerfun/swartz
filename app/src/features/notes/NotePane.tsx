"use client";
/** Edit a note's title and Markdown while the shared draft owns autosave. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";
import { NoteSkeleton } from "@/components/LoadingViews";
import { useEffect, useSyncExternalStore, useState } from "react";
import { api, ApiError, errorText } from "@/lib/api";
import type { Note } from "@/lib/types";
import { notes, type Insertion } from "./note-store";
import MarkdownEditor from "./MarkdownEditor";
import { useConfirmation } from "@/components/ui/controls";
/** Edit a saved note while the shared draft store owns autosave beyond this tab's lifetime. */
export default function NotePane({
  id,
  onChanged,
  onOpen,
  focus,
  onFocused,
}: {
  id: string;
  onChanged: () => void;
  onOpen: (note: Note) => void;
  focus?: Insertion;
  onFocused?: () => void;
}) {
  const { t: tr } = useTranslation();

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
  if (!draft)
    return error ? (
      <Alert variant="destructive" className="error-bar">
        {unavailable
          ? tr("This note no longer exists or is not accessible.")
          : tr("Unable to load note: {{error}}", { error })}
        {!unavailable && (
          <Button
            variant="ghost"
            onClick={() => setReadAttempt((value) => value + 1)}
          >
            {tr("Reload")}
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
        documentHeading={
          <div
            role="heading"
            aria-level={2}
            aria-label={draft.note.title || tr("Untitled note")}
          >
            <Input
              className="note-document-title"
              aria-label={tr("Note title")}
              value={draft.note.title}
              placeholder={tr("Untitled note")}
              onChange={(event) =>
                notes.edit(id, { title: event.target.value })
              }
            />
          </div>
        }
        note={draft.note}
        onChange={(markdown) => notes.edit(id, { markdown })}
        onSave={() => void notes.flush(id)}
      />
      {confirmation.dialog}
    </section>
  );
}
