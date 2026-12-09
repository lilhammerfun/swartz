"use client";
/** An excerpt exists only until the user chooses a note; persistence belongs to the note's draft store. */
import { useRef, useState } from "react";
import { Dialog } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import type { Folder, Note, NoteSummary } from "@/lib/types";
import { notes } from "./note-store";
import NoteBrowser from "./NoteBrowser";

/** Select an explicit target and append to its current draft, preserving unsaved edits. */
export default function ExcerptDialog({
  text,
  items,
  folders,
  onClose,
  onAdded,
}: {
  text: string;
  items: NoteSummary[];
  folders: Folder[];
  onClose: () => void;
  onAdded: (note: Note, range: { from: number; to: number }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const completed = useRef(false);
  /** Guard only the in-flight selection; subsequent save retries operate on the existing revision. */
  async function add(
    target: Pick<Note, "id"> | null,
    folderId: string | null = null,
  ) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const note = target
        ? (notes.get(target.id)?.note ??
          (await api<Note>(`/notes/${target.id}`)))
        : await api<Note>("/notes", {
            method: "POST",
            body: JSON.stringify({ folderId }),
          });
      notes.seed(note);
      const range = notes.append(note.id, text);
      completed.current = true;
      onAdded(notes.get(note.id)!.note, range);
    } catch (error) {
      setError(errorText(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Add to note"
      onClose={onClose}
      busy={busy}
      className="excerpt-dialog"
      restoreFocus={() => !completed.current}
    >
      <blockquote className="excerpt-preview">{text}</blockquote>
      <NoteBrowser
        items={items}
        folders={folders}
        disabled={busy}
        onChoose={(note) => void add(note)}
        onCreate={(folderId) => void add(null, folderId)}
      />
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
        </Alert>
      )}
      <div className="dialog-actions">
        {busy && <Spinner aria-label="Adding to note" />}
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}
