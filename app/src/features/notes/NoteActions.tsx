"use client";
/** Share note creation, visit recording and excerpt insertion between learning and the Library. */
import { useTranslation } from "react-i18next";
import { useEffect, useEffectEvent, useState } from "react";
import { api, errorText } from "@/lib/api";
import type { Note } from "@/lib/types";
import dynamic from "next/dynamic";
import { notes, type Insertion } from "@/features/notes/note-store";
import type { Excerpt } from "@/features/notes/excerpt";
import { useWorkspace } from "@/features/workspace/Workspace";
import { useNotes } from "@/features/workspace/useWorkspaceData";

const ExcerptDialog = dynamic(() => import("@/features/notes/ExcerptDialog"));

/** Each destination supplies how to open the newly created note. */
export function useCreateNote(openNote: (note: Note) => void) {
  const { refreshActivity, refreshNotes, setError } = useWorkspace();
  const { t: tr } = useTranslation();
  const [creatingNote, setCreatingNote] = useState(false);
  /** Create a named empty note in the account Library and open its editor. */
  async function createNote() {
    if (creatingNote) return;
    setCreatingNote(true);
    try {
      const n = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({ title: tr("Untitled note") }),
      });
      notes.seed(n);
      openNote(n);
      refreshActivity();
      refreshNotes();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreatingNote(false);
    }
  }

  return { creatingNote, createNote };
}

/** Record the visible note once when the reader changes documents. */
export function useNoteVisit(id?: string) {
  const { refreshNotes, setError } = useWorkspace();
  const { t: tr } = useTranslation();
  /** Persist account-level usage separately from reading and autosaving the note body. */
  function recordNoteUse(id: string) {
    void api<Note>(`/notes/${id}/open`, { method: "POST" })
      .then(() => refreshNotes())
      .catch((error) =>
        setError(
          tr("Unable to update recent notes: {{error}}", {
            error: errorText(error),
          }),
        ),
      );
  }
  const visitNote = useEffectEvent(recordNoteUse);
  useEffect(() => {
    if (id) visitNote(id);
  }, [id]);
}
/** Load the target list only while a saved quote is being placed in a note. */
export function SaveExcerpt({
  excerpt,
  onClose,
  openNote,
  providerId,
}: {
  excerpt: Excerpt;
  onClose: () => void;
  openNote: (note: Note) => void;
  providerId?: string;
}) {
  const {
    learning: { setNoteFocus },
    refreshActivity,
    refreshNotes,
  } = useWorkspace();
  const { noteList, notesQuery } = useNotes();
  /** Open the editor and highlight only the confirmed insertion, without reapplying it on save. */
  function excerptAdded(note: Note, range: Insertion) {
    onClose();
    openNote(note);
    setNoteFocus({ id: note.id, ...range });
    refreshActivity();
    refreshNotes();
  }
  return (
    <ExcerptDialog
      excerpt={excerpt}
      providerId={providerId}
      items={noteList}
      notesLoading={notesQuery.isPending}
      notesError={notesQuery.error ? errorText(notesQuery.error) : ""}
      onRetryNotes={refreshNotes}
      onClose={onClose}
      onAdded={excerptAdded}
    />
  );
}
