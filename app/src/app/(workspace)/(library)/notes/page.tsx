"use client";
/** Resolve a Library list or an account note independently of the active conversation. */
import { useTranslation } from "react-i18next";
import { NoteSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import RenameDialog from "@/components/RenameDialog";
import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { notesHref, chatsHref } from "@/features/workspace/navigation";
import { api, errorText } from "@/lib/api";
import type { Note, NoteSummary } from "@/lib/types";
import NotesHome from "@/features/notes/NotesHome";
import dynamic from "next/dynamic";
import { notes } from "@/features/notes/note-store";
import { useWorkspace, ProjectsError } from "@/features/workspace/Workspace";
import { useNotes } from "@/features/workspace/useWorkspaceData";
import { useNoteVisit, useCreateNote } from "@/features/notes/NoteActions";
import { useDiscussion } from "@/features/chat/useDiscussion";

const NotePane = dynamic(() => import("@/features/notes/NotePane"), {
  loading: () => <NoteSkeleton standalone />,
});

/** Reuse the draft store for navigation, renaming and follow-up excerpts. */
export default function NotesPage() {
  const {
    locationState,
    router,
    missingProject,
    projectId,
    selectedProject,
    fallbackProject,
    finishNavigation,
    confirmation,
    readerScroll,
    scrollPositions,
    refreshNotes,
    refreshActivity,
    learning,
    projectsQuery,
  } = useWorkspace();
  const { noteFocus, setNoteFocus, setTabs } = learning;
  const { notesQuery, noteList } = useNotes();
  const { note: libraryNoteId, query: search } = locationState;
  const { t: tr } = useTranslation();
  const activeDraft = useSyncExternalStore(
    notes.subscribe,
    () => (libraryNoteId ? notes.get(libraryNoteId) : undefined),
    () => undefined,
  );
  const currentNote =
    activeDraft?.note ?? noteList.find((note) => note.id === libraryNoteId);
  const [renamingNote, setRenamingNote] = useState<Pick<
    Note,
    "id" | "title"
  > | null>(null);

  const pendingScope = !!libraryNoteId && !currentNote && notesQuery.isPending;
  const { startingSession, startSession } = useDiscussion({
    note: activeDraft?.note,
  });
  useNoteVisit(currentNote?.id);
  const { creatingNote, createNote } = useCreateNote(openNote);
  /** Library links follow their own note, while chat tabs retain the active conversation. */
  function openNote(n: Pick<Note, "id" | "title">) {
    router.push(notesHref(search, n.id), { scroll: false });
    finishNavigation();
  }
  /** Filter the list without adding one history entry per keystroke. */
  function searchLibrary(value: string) {
    window.history.replaceState(null, "", notesHref(value, libraryNoteId));
  }
  /** Card summaries only contain a preview. Load the body once and preserve any unsaved edits. */
  async function loadNoteDraft(note: Pick<Note, "id">) {
    if (!notes.get(note.id)) notes.seed(await api<Note>(`/notes/${note.id}`));
  }
  /** Deleting a note closes its view only after the server accepts the current version. */
  function deleteNote(n: NoteSummary) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: n.title }),
      description: tr(
        "This note will be removed from the list and its open tabs will close. Chats will be kept.",
      ),
      label: tr("Delete note"),
      action: async () => {
        await api(`/notes/${n.id}`, {
          method: "DELETE",
          headers: {
            "If-Match": `"${notes.get(n.id)?.note.version ?? n.version}"`,
          },
        });
        notes.remove(n.id);
        if (new URLSearchParams(window.location.search).get("note") === n.id)
          router.replace(notesHref(search), { scroll: false });
        setTabs((items) => items.filter((tab) => tab.id !== n.id));
        refreshActivity();
        refreshNotes();
      },
    });
  }
  const noteTitle = currentNote
    ? currentNote.title || tr("Untitled note")
    : tr("Note");

  return (
    <>
      <title>
        {locationState.invalid
          ? tr("Page not found")
          : libraryNoteId
            ? noteTitle
            : missingProject
              ? tr("Project unavailable")
              : tr("Notes")}
      </title>
      <div className="primary-pane">
        {locationState.invalid || missingProject ? (
          <section className="page-state" role="alert">
            <h1>
              {locationState.invalid
                ? tr("Page not found")
                : tr("Project unavailable")}
            </h1>
            <p>
              {locationState.invalid
                ? tr("This workspace address is not recognized.")
                : tr("This project no longer exists or is not accessible.")}
            </p>
            <Button asChild>
              <Link
                href={fallbackProject ? notesHref() : chatsHref()}
                scroll={false}
              >
                {fallbackProject ? tr("Notes") : tr("Back to OpenSwartz")}
              </Link>
            </Button>
          </section>
        ) : pendingScope ? (
          <NoteSkeleton standalone={!!libraryNoteId} />
        ) : locationState.discussion && !selectedProject ? (
          projectsQuery.isPending ? (
            <NoteSkeleton standalone />
          ) : (
            <ProjectsError />
          )
        ) : libraryNoteId ? (
          <NotePane
            key={libraryNoteId}
            id={libraryNoteId}
            libraryHref={notesHref(search)}
            onOpen={openNote}
            scrollRef={readerScroll}
            onFollowUp={startSession}
            busy={
              !projectId || startingSession || activeDraft?.status !== "saved"
            }
            focus={noteFocus?.id === libraryNoteId ? noteFocus : undefined}
            onFocused={() => setNoteFocus(null)}
            onChanged={refreshNotes}
          />
        ) : (
          <NotesHome
            creating={creatingNote}
            onCreate={createNote}
            items={noteList}
            onRename={setRenamingNote}
            onSearch={searchLibrary}
            onDelete={deleteNote}
            query={search}
            searching={notesQuery.isPending}
            error={notesQuery.error ? errorText(notesQuery.error) : ""}
            onRetry={refreshNotes}
            scrollPositions={scrollPositions.current}
            scrollKey={notesHref(search)}
          />
        )}
      </div>
      {renamingNote && (
        <RenameDialog
          key={renamingNote.id}
          heading={tr("Rename note")}
          label={tr("Note name")}
          initialName={renamingNote.title}
          onClose={() => setRenamingNote(null)}
          onSave={async (title) => {
            if (title !== renamingNote.title) {
              await loadNoteDraft(renamingNote);
              await notes.flush(renamingNote.id, { title });
              refreshNotes();
            }
            setRenamingNote(null);
          }}
        />
      )}
    </>
  );
}
